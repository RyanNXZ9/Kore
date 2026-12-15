import { queryCanvas } from "@opencode/util/kore-connectors"
import { SystemPart } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import { Tool } from "@opencode/schema/tool"
import {
  addWatchedFolder,
  createApprovalPlan,
  enqueueTask,
  loadAutomationState,
  saveMacro,
  upsertRule,
} from "@opencode/util/kore-automation"
import { buildMindMapFromText, compareItems, getMemoryTimeline, parseCsvToChartData } from "@opencode/util/kore-viz"
import { globalSemanticSearch } from "@opencode/util/kore-memory"
import { Effect, Schema } from "effect"

const exec = (work: () => unknown | Promise<unknown>) =>
  Effect.tryPromise({
    try: async () => ({ content: JSON.stringify(await work()) }),
    catch: (cause) => new Tool.Error({ message: cause instanceof Error ? cause.message : "Erro na automação Kore" }),
  })

export const KoreAgentToolsPlugin = define({
  id: "kore.agent.tools",
  effect: Effect.fn(function* (ctx) {
    yield* ctx.tool.transform((editor) => {
      editor.add({
        name: "kore_canvas",
        description: "Controle o Agent Canvas local do Kore. list retorna os quadros e assistentes. get e status usam id. Para criar ou editar use put com definition em JSON {name,goal,nodes:[{id,type,agent,task,x,y,next,alt}],mode}. id do quadro só para editar. Tipos start, agent, condition (task contém trecho esperado, alt se falso), approval, code (patch em clone), review (alt se reprovado), end. next e alt apontam para ids. agent usa id da biblioteca. mode: auto, spec ou best. run envia objetivo goal para execução. stop interrompe, remove exclui com confirmação. Só solicite execução ou exclusão mediante pedido explícito. Nunca aprove pelo chat.",
        input: Schema.Struct({
          action: Schema.Literals(["list","get","status","put","run","stop","remove"]),
          id: Schema.optional(Schema.String),
          definition: Schema.optional(Schema.String),
          goal: Schema.optional(Schema.String),
        }),
        options: { codemode: { pinned: true } },
        execute: input => exec(() => queryCanvas({ ...input, directory: ctx.location.directory })),
      })
      editor.add({
        name: "kore_rule_manage",
        description:
          "Cria ou lista fluxos 'se isso, então aquilo' no Kore (ex: se chegar e-mail do banco, resumir e avisar).",
        input: Schema.Struct({
          action: Schema.Literals(["list", "create"]),
          name: Schema.optional(Schema.String),
          trigger: Schema.optional(Schema.Literals(["email_received", "folder_file", "schedule", "manual"])),
          contains: Schema.optional(Schema.String),
          ruleAction: Schema.optional(
            Schema.Literals(["summarize_and_notify", "rename_file", "classify_file", "dot_task", "run_macro"]),
          ),
        }),
        options: { codemode: { pinned: true } },
        execute: (input) =>
          exec(() => {
            if (input.action === "list") return { rules: loadAutomationState().rules }
            if (!input.name) throw Error("Informe o nome da regra.")
            return upsertRule({
              name: input.name,
              enabled: true,
              trigger: input.trigger ?? "email_received",
              condition: { field: "any", contains: input.contains ?? "" },
              action: input.ruleAction ?? "summarize_and_notify",
            })
          }),
      })

      editor.add({
        name: "kore_macro_manage",
        description: "Salva ou lista roteiros gravados de ações repetíveis no Kore.",
        input: Schema.Struct({
          action: Schema.Literals(["list", "save"]),
          name: Schema.optional(Schema.String),
          description: Schema.optional(Schema.String),
          steps: Schema.optional(
            Schema.Array(
              Schema.Struct({
                type: Schema.Literals(["prompt", "tool", "connector", "file_op", "notify"]),
                label: Schema.String,
                payload: Schema.String,
              }),
            ),
          ),
        }),
        options: { codemode: { pinned: true } },
        execute: (input) =>
          exec(() => {
            if (input.action === "list") return { macros: loadAutomationState().macros }
            if (!input.name || !input.steps?.length) throw Error("Informe name e steps.")
            return saveMacro({ name: input.name, description: input.description || "", steps: [...input.steps] })
          }),
      })

      editor.add({
        name: "kore_watch_folder",
        description:
          "Adiciona ou lista pastas observadas para resumir, renomear ou classificar arquivos automaticamente.",
        input: Schema.Struct({
          action: Schema.Literals(["list", "add"]),
          path: Schema.optional(Schema.String),
          mode: Schema.optional(Schema.Literals(["summarize", "rename", "classify"])),
        }),
        options: { codemode: { pinned: true } },
        execute: (input) =>
          exec(() => {
            if (input.action === "list") return { folders: loadAutomationState().watchedFolders }
            if (!input.path) throw Error("Informe o caminho absoluto da pasta.")
            return addWatchedFolder({ path: input.path, mode: input.mode ?? "classify" })
          }),
      })

      editor.add({
        name: "kore_task_queue",
        description: "Enfileira uma tarefa em segundo plano ou lista o progresso da fila do Kore.",
        input: Schema.Struct({
          action: Schema.Literals(["list", "enqueue"]),
          title: Schema.optional(Schema.String),
          detail: Schema.optional(Schema.String),
        }),
        options: { codemode: { pinned: true } },
        execute: (input) =>
          exec(() => {
            if (input.action === "list") return { queue: loadAutomationState().queue }
            if (!input.title) throw Error("Informe title da tarefa.")
            return enqueueTask({ title: input.title, source: "agent", detail: input.detail })
          }),
      })

      editor.add({
        name: "kore_approval_plan",
        description:
          "Cria um plano com aprovação por etapa (step-by-step) para o usuário liberar passo a passo com histórico auditável.",
        input: Schema.Struct({
          action: Schema.Literals(["list", "create"]),
          title: Schema.optional(Schema.String),
          description: Schema.optional(Schema.String),
          steps: Schema.optional(
            Schema.Array(
              Schema.Struct({
                title: Schema.String,
                action: Schema.String,
                detail: Schema.String,
              }),
            ),
          ),
        }),
        options: { codemode: { pinned: true } },
        execute: (input) =>
          exec(() => {
            if (input.action === "list") return { approvals: loadAutomationState().approvals }
            if (!input.title || !input.steps?.length) throw Error("Informe title e steps.")
            return createApprovalPlan({
              title: input.title,
              description: input.description || "",
              steps: [...input.steps],
            })
          }),
      })

      editor.add({
        name: "kore_chart_from_csv",
        description:
          "Converte dados de planilha ou CSV em séries estruturadas para gráfico no chat (barra, linha ou pizza).",
        input: Schema.Struct({
          csv: Schema.String,
          chartType: Schema.optional(Schema.Literals(["bar", "line", "pie"])),
        }),
        options: { codemode: { pinned: true } },
        execute: (input) =>
          exec(() => ({
            chartType: input.chartType ?? "bar",
            ...parseCsvToChartData(input.csv),
          })),
      })

      editor.add({
        name: "kore_memory_timeline",
        description:
          "Consulta a linha do tempo cronológica de tudo o que o Dot e a Rede de Notas aprenderam sobre o usuário.",
        input: Schema.Struct({
          limit: Schema.optional(Schema.Number),
        }),
        options: { codemode: { pinned: true } },
        execute: (input) =>
          exec(() => ({
            entries: getMemoryTimeline().slice(0, Math.min(100, Math.max(1, input.limit ?? 30))),
          })),
      })

      editor.add({
        name: "kore_global_search",
        description:
          "Busca semântica global cruzando todas as Redes de Notas de todos os projetos e todas as memórias/tarefas/eventos do Dot (ex: 'o que eu decidi semana passada sobre X?').",
        input: Schema.Struct({
          query: Schema.String,
          limit: Schema.optional(Schema.Number),
        }),
        options: { codemode: { pinned: true } },
        execute: (input) =>
          exec(async () => ({
            results: await globalSemanticSearch(input.query, { limit: input.limit }),
          })),
      })

      editor.add({
        name: "kore_mindmap",
        description: "Gera um mapa mental estruturado automaticamente a partir de uma conversa ou documento.",
        input: Schema.Struct({
          text: Schema.String,
          title: Schema.optional(Schema.String),
        }),
        options: { codemode: { pinned: true } },
        execute: (input) => exec(() => buildMindMapFromText(input.text, input.title)),
      })

      editor.add({
        name: "kore_compare",
        description:
          "Compara produtos ou ações em tabela com prós, contras, nota e cotação real (quando ticker for informado).",
        input: Schema.Struct({
          items: Schema.Array(
            Schema.Struct({
              name: Schema.String,
              price: Schema.optional(Schema.String),
              ticker: Schema.optional(Schema.String),
              score: Schema.optional(Schema.Number),
              pros: Schema.optional(Schema.Array(Schema.String)),
              cons: Schema.optional(Schema.Array(Schema.String)),
            }),
          ),
        }),
        options: { codemode: { pinned: true } },
        execute: (input) =>
          exec(() =>
            compareItems(
              input.items.map((i) => ({
                ...i,
                pros: i.pros ? [...i.pros] : undefined,
                cons: i.cons ? [...i.cons] : undefined,
              })),
            ),
          ),
      })
    })

    yield* ctx.session.hook("context", (event) =>
      Effect.sync(() => {
        const request =
          event.messages
            .findLast((m) => m.role === "user")
            ?.content.flatMap((p) => (p.type === "text" ? [p.text] : []))
            .join(" ") ?? ""
        const chart =
          /gr[aá]fico|chart|plotar|visualiz[ae].*dados|evolu[çc][aã]o|tend[eê]ncia|distribui[çc][aã]o/i.test(request) &&
          !/sem gr[aá]fico|n[aã]o .*gr[aá]fico/i.test(request)
        const mode = /pizza|fatia|propor[çc]|participa[çc]/i.test(request)
          ? "pie"
          : /linha|hist[oó]rico|evolu[çc]|tend[eê]ncia|ao longo/i.test(request)
            ? "line"
            : "bar"
        event.system.push(
          SystemPart.make(
            [
              "Responda no idioma da pessoa. Comece pela conclusão e explique os dados que a sustentam. Respeite o formato pedido. Não invente medições, ações executadas ou fontes. Para dados atuais, consulte as ferramentas disponíveis e informe fonte, data e unidade. Se faltarem dados, peça apenas o necessário.",
              chart
                ? "Para um pedido de visualização com dados disponíveis, inclua o gráfico interativo no chat, no formato abaixo. Prefira " +
                  mode +
                  ". Se o pedido for de programação, explique ou implemente o código solicitado."
                : "Use gráficos quando uma comparação quantitativa for mais fácil de entender visualmente. Não acrescente gráficos a saudações ou quando a pessoa pedir só texto.",
              'Formato do gráfico: abra uma linha com ```kore-chart, em seguida JSON válido e feche com ``` em linha própria. Exemplo de estrutura (substitua todos os dados):\n```kore-chart\n{"type":"line","title":"Pedidos por mês","labels":["Jan","Fev"],"series":[{"name":"Pedidos","values":[12,18]}]}\n```',
              "Use line para evolução temporal, bar para categorias e pie apenas para partes não negativas de um total com uma única série. Cada série deve ter um número por rótulo. Não transforme lacunas em zeros. Após o gráfico, destaque o principal padrão e suas limitações, sem repetir os números em prosa.",
              '- Tabela comparativa com prós e contras: bloco ```kore-compare com JSON {"title":"...","items":[{"name":"...","price":"...","score":8.5,"pros":["..."],"cons":["..."],"verdict":"..."}]}.',
              "- Mapa mental interativo: bloco ```kore-mindmap com títulos # / ## e itens com -.",
            ].join("\n"),
          ),
        )
      }),
    )
  }),
})
