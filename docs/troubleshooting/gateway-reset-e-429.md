# Gateway OpenNexus — Reset, 429 e diagnóstico

Como funciona o reset do limite free do `opencode.ai`, como evitar o 429, e um
catálogo do que funciona e do que não funciona (com as evidências de onde cada
conclusão saiu — inclusive dos erros de diagnóstico já cometidos).

Fonte das evidências: código do LarpCode (`packages/core/src/plugin/larpcode-auto-rotate.ts`,
`packages/util/src/larpcode-impersonate-fetch.ts`) e bisects documentados no
relatório de engenharia reversa do pool free.

---

## 1. O que é o 429 do pool free

O gateway free do `opencode.ai` (`/zen/v1/chat/completions` e
`/inference/openai/v1/chat/completions`) responde:

```
HTTP 429
{"type":"error","error":{"type":"FreeUsageLimitError",
 "message":"Free usage limit reached. ..."}}
```

**O 429 é enganoso.** A mesma resposta aparece em dois casos completamente
diferentes:

| Causa real | Aparência |
|---|---|
| Quota do pool/janela realmente esgotada (janela seca global) | 429 "Free usage limit reached" |
| Requisição **sem a forma esperada** (headers de fio errados, corpo sem forma de agente) | 429 "Free usage limit reached" **idêntico** |

O `retry-after` pode vir absurdo (já observado ~23h / 8.815.000s). É **ruído** —
não representa quota real. Conclusão: não confie na mensagem; diagnostique pela
seção 5.

## 2. Como o reset funciona (e o que ele NÃO é)

### O que o reset É

O "Reset" do LarpCode (e agora do Kore) é **apenas**:

1. **Rotacionar o egress** — novo registro WARP (`warp-cli` re-register + novo
   túnel) ou novo circuito Tor (`SIGNAL NEWNYM` + reciclagem do pool de
   conexões).
2. **Limpar o cooldown local** do primário na gateway (equivalente ao
   `clearFreeLimit()`): identidade nova pode ter quota nova, então o próximo
   request volta a sondar o `opencode.ai` imediatamente.

No Kore isso acontece em dois lugares:

- **Automático** — a cascade da gateway (`_build_attempt_plan`): depois de um
  429 no primário, o próximo passo é um request "degraded + rotate" que chama
  `_rotate_egress()`.
- **Manual** — `rotate_now` na API do daemon, e o botão de rotação da UI.

Cooldown local: **clampado em 30–300s** (`_parse_cooldown_seconds`), nunca
aceita o `retry-after` absurdo do servidor.

### O que o reset NÃO é

- **Não há reset de banco de dados.** Vasculhamos o código do LarpCode inteiro:
  não existe nenhuma limpeza de sqlite/IndexedDB/arquivo de estado que limpe
  quota. O `larpcode-clear.ts` é papel de parede do tema, não quota. Qualquer
  teoria de "resetar banco" está errada.
- **Não troca session id / project id / UA / client label para "zerar" quota.**
  O comentário do auto-rotate do LarpCode é explícito: rotacionar esses valores
  **causa** recusas (o gateway recusa forma não-oficial com 429 sintético),
  não as limpa.

## 3. O que o gateway free exige na requisição

A requisição precisa parecer vinda de um **cliente opencode real**, em três
camadas:

### 3.1. Headers de fio (o que a gateway do Kore faz)

| Header | Valor | Nota |
|---|---|---|
| `authorization` | `Bearer public` (literal) | Token derivado é rejeitado |
| `user-agent` | `opencode/local/<versão>/cli` | Versão ≥ 1.18. A gateway detecta a versão do opencode instalado (fallback `2.3.0`) |
| `x-opencode-session-id` / `x-opencode-session` / `x-session-affinity` / `x-session-id` | `ses_<12 hex de tempo><14 base62>` | **Fresco a cada chat completion** (o original cria sessão por run) |
| `x-opencode-project` | 40 hex | Valor aleatório funciona; só o formato importa |
| `x-opencode-client` | `cli` | |

**Histórico do Kore:** a gateway mandava `User-Agent: OpenNexus-Gateway/1.0` e
nenhum header de sessão — por isso levava 429 em qualquer IP, mesmo com WARP
recém-rotacionado. Corrigido: os headers acima são enviados em toda tentativa
no primário (backends keyless não recebem nada disso).

### 3.2. Corpo com forma de agente

Quando o cliente é o **opencode real** (nosso caso: o desktop manda o request
para `http://127.0.0.1:4199/v1` e a gateway repassa), o corpo **já sai oficial**
— prompt de sistema do agente (21.362 chars) + as 7 tools core
(`edit`, `glob`, `grep`, `read`, `todowrite`, `webfetch`, `write`). A gateway do
Kore **não injeta nem injetará** shape: o `sanitize` do contexto só deduplica
tools por nome e cap o system em 32k chars (o prompt oficial passa inteiro).

Se um dia o Kore servir clientes que não constroem o corpo oficial (curl,
scripts), o 429 volta por forma — nesse caso, o request precisa ganhar o corpo
de agente antes de ir ao upstream.

### 3.3. O que NÃO discrimina (não perca tempo nisso)

Verificado por bisect A/B com controle intercalado:

- **IP de saída** — tor com 5-6 circuitos novos e warp re-registrado: todos
  429 quando a forma estava errada; todos 200 quando a forma estava certa.
- **Sessão pegajosa vs. fresca** — sessão nova sozinha não resolveu nada.
- **`x-opencode-project`** — aleatório funciona igual ao derivado do path.
- **Fingerprint TLS / biblioteca de fetch** — undici idêntico nos dois projetos,
  mesmo ALPN, mesmo SOCKS5. Transporte não é o discriminador.

## 4. O que funciona e o que não funciona (catálogo)

### ✅ Funciona

| Prática | Evidência |
|---|---|
| Headers de fio oficiais (seção 3.1) | Paridade com o build original; requests perfeitos dão 200 na primeira tentativa |
| Corpo oficial do opencode real (sem reescrita) | O desktop já constrói o corpo certo; gateway repassa |
| Rotação de egress + limpar cooldown local após 429 | Reset do LarpCode; implementado em `_rotate_egress()` |
| Cooldown local clampado 30–300s | `FREE_LIMIT_*` do LarpCode; `retry-after` de 23h é ruído |
| Um request por sessão, testes espaçados dezenas de segundos | Rajadas drenam a janela e fazem até request perfeito dar 429 |
| Controle intercalado em todo teste (request verbatim conhecido-bom) | O mesmo request verbatim deu 200 às 00:57 e 429 às 00:59 |

### ❌ Não funciona (tentado e refutado)

| Tentativa | Por que falha |
|---|---|
| Rotacionar IP sem corrigir headers de fio | 429 é recusa de forma, não de IP — 24 hops de guard com probe ✓ e chat ✗ 17s depois |
| Trocar session id / project id / UA aleatórios para "zerar quota" | O gateway recusa forma não-oficial com o mesmo 429 (auto-rotate do LarpCode: "rotating those values causes the refusals") |
| Reset de banco de dados / limpar estado local de quota | Não existe tal mecanismo nem no LarpCode nem no opencode; quota é controlada no servidor |
| Confiar no status 200 como prova de sucesso | 200 pode ser do **fallback** (Pollinations etc. — ver seção 5); sempre checar o header `x-larpcode-fallback` no LarpCode / `last_model` + `last_model_backend` no Kore |
| Confiar no `retry-after` do servidor | Valores absurdos (~23h); a mensagem do 429 não distingue quota de forma |
| Testar com rajadas de requests | Drena a janela de quota e inverte conclusões (request perfeito também dá 429) |
| Token derivado do nonce como credencial | Rejeitado; só `Bearer public` literal |
| `max_tokens`/`max_completion_tokens` como requisito | É opcional — remover dá 200 também |
| `b3`/`traceparent` como requisito | Não obrigatórios (remover → 200) |

### ⚠️ Situação especial: janela seca global

O pool anônimo tem períodos em que **até requests perfeitos levam 429** (ex.:
a partir de ~01:18 UTC de 2026-12-09, por horas). Não há nada a fazer exceto
esperar e re-testar com controle intercalado. Sinal: o controle verbatim
conhecido-bom também falha na mesma janela.

## 5. Como diagnosticar quando voltar a falhar

1. **Olhe o log da gateway** — `~/.local/share/Kore/logs/gateway.log`:
   `attempt N (<model>) HTTP 429` seguido do cooldown aplicado. Com o clamp
   novo, retry em no máximo 5min (antes podia ser 1h).
2. **Descarte fallback silencioso** — na resposta via gateway, confira qual
   backend atendeu (`GET /stats` do daemon: `last_model`, `last_model_backend`).
   Se respostas vierem de GPT-4o/mini etc., foi fallback, não o pool free.
3. **Controle intercalado** — rode um request conhecido-bom (do desktop real)
   e o problemático na mesma janela, espaçados ~6s+. Controle passa e o seu
   falha → diferença de requisição. Ambos falham → janela seca; espere.
4. **Bisect de headers** — conferir seção 3.1: UA do opencode, sessão fresca
   por request, `Bearer public`. A gateway loga no modo verboso.
5. **Se o opencode mudar o prompt/tools** (corpo recusado mesmo com headers
   certos): re-capturar o shape de um run real do opencode e atualizar quem
   injeta corpo (hoje: ninguém — o corpo vem do desktop).

## 6. Resumo operacional

- 429 não é diagnóstico — é sintoma de duas causas distintas.
- Reset = egress novo + cooldown local limpo. Nada de banco de dados.
- Corpo: intocado (vem do opencode real). Headers: identidade de fio oficial,
  sessão fresca por request.
- Suspeite de fallback antes de suspeitar do pool.
- Teste sempre com controle intercalado e espaçado; rajadas envenenam o teste.
