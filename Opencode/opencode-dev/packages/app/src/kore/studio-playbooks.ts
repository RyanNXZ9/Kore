const recipes = [
  [
    "Engenharia",
    "contratos entre módulos, falhas de integração e compatibilidade",
    "um plano de mudança por arquivo com testes e reversão",
  ],
  [
    "Conteúdo",
    "público, intenção, fontes primárias e consistência de voz",
    "uma peça pronta para revisão com título, texto, chamada e fatos a confirmar",
  ],
  [
    "Comercial",
    "perfil de cliente, necessidade, evidência de valor e objeções",
    "um roteiro de descoberta, proposta de valor e próxima ação sem enviar mensagens",
  ],
  [
    "Operações",
    "dependências, sinais de degradação, impacto e janela de mudança",
    "um procedimento operacional com responsáveis, critérios de parada e recuperação",
  ],
  [
    "Dados",
    "granularidade, campos ausentes, duplicatas e viés de amostragem",
    "um relatório reproduzível com origem, método, métricas e incertezas",
  ],
  [
    "Produto",
    "jornada principal, acessibilidade, estados de erro e telas pequenas",
    "um fluxo de interação com textos de interface e critérios de usabilidade",
  ],
  [
    "Conteúdo",
    "canais, dúvidas recorrentes, moderação e frequência",
    "uma pauta semanal com mensagens por canal e critérios de resposta",
  ],
  [
    "Produto",
    "segmento, problema, alternativa existente e hipótese mais arriscada",
    "uma decisão de produto com experimento, custo e limiar para avançar",
  ],
  [
    "Engenharia",
    "entradas, chamadas, consumidores, compatibilidade e falhas parciais",
    "uma proposta técnica com interfaces, exemplos e estratégia de migração",
  ],
  [
    "Produto",
    "tarefas críticas, navegação por teclado, carregamento e recuperação de falhas",
    "uma sequência de telas com componentes, textos e casos de teste",
  ],
  [
    "Dados",
    "esquema, chaves, cardinalidade, transações e impacto em consultas",
    "uma análise com consultas reproduzíveis, validação dos totais e reversão",
  ],
  [
    "Engenharia",
    "cenário mínimo, versão, resultado esperado, resultado observado e fronteira da falha",
    "uma matriz de regressão com reprodução, evidências e teste que detecta a falha original",
  ],
  [
    "Conteúdo",
    "leitor, argumentos, referências verificáveis e exemplos práticos",
    "um texto publicável organizado por intenção com revisão factual",
  ],
  [
    "Comercial",
    "funil, segmento, promessa verificável, canal e restrições",
    "uma sequência pronta com variantes, calendário e métrica de conversão",
  ],
  [
    "Operações",
    "ativos, permissões mínimas, logs, impacto e recuperação",
    "um diagnóstico defensivo com evidências, ações priorizadas e validação posterior",
  ],
  [
    "Pessoas",
    "responsabilidades, experiência necessária, inclusão e critérios observáveis",
    "um roteiro com tempo, atividades, rubrica de avaliação e acompanhamento",
  ],
  [
    "Dados",
    "linha de base, separação temporal, vazamento de dados e custo de erro",
    "um protocolo experimental com comparação, limitações e regra de escolha",
  ],
  [
    "Atendimento",
    "sintoma, ambiente, urgência e informações privadas a omitir",
    "uma resposta para o cliente, passos verificáveis e regra de escalonamento",
  ],
]
export function recipe(id: string) {
  const i = Number(id.split("-")[1])
  return (
    (/^team-\d+$/.test(id) && recipes[i < 7 ? i : 7 + Math.floor((i - 7) / 5)]) || [
      "Personalizadas",
      "escopo, restrições, fontes e riscos",
      "uma entrega verificável no formato pedido",
    ]
  )
}
export function instructions(id: string, name: string, role: string) {
  const [, checks, result] = recipe(id)
  const intro = "Equipe " + name + ". Examine " + checks + ". Prepare " + result + ". "
  return (
    intro +
    ({
      lead: "Traduza o pedido em uma decisão concreta e indique o que fica fora do escopo. Consulte o material disponível e cite onde encontrou cada restrição. Separe fatos, hipóteses e lacunas. Defina critérios de aceite numerados e como verificar cada um. Passe à execução a ordem das tarefas, entradas necessárias e riscos prioritários.",
      work: "Use os critérios do líder e as evidências disponíveis. Produza o artefato solicitado por inteiro. Explique decisões irreversíveis e teste um caso comum e um limite quando aplicável. Se receber uma revisão, corrija cada pendência mantendo os trechos aceitos. Identifique verificações não executadas e dados ausentes. Não invente medições.",
      review:
        "Revise de forma independente. Primeiro confronte o artefato com o pedido e os critérios numerados. Depois procure contradições, omissões, riscos e um contraexemplo. Só bloqueie por falhas concretas, apontando trecho, impacto e correção verificável. Se aprovado, entregue a versão integral ao solicitante, com as limitações relevantes, sem transcrever a discussão interna.",
    }[role] || "")
  )
}
