import { createEffect, createMemo, createSignal, onCleanup, onMount, Show, type Component } from "solid-js"
import { Portal } from "solid-js/web"
import { Button } from "@opencode/ui/button"
import "./tutorial.css"

const TUTORIAL_STORAGE_KEY = "kore.tutorial.v1.state"

export function openKoreTutorial(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("kore:open-tutorial"))
  }
}

interface SpotlightRect {
  top: number
  left: number
  width: number
  height: number
}

interface TutorialAction {
  label: string
  href?: string
  variant?: "contrast" | "outline" | "ghost"
  onClick?: () => void
}

interface TutorialStep {
  id: string
  badge: string
  title: string
  body: string
  bullets?: string[]
  selector?: string
  pad?: number
  actions?: TutorialAction[]
}

const STEPS: readonly TutorialStep[] = [
  {
    id: "titlebar",
    badge: "Passo 1 · Navegação",
    title: "Barra superior, abas e perfil",
    body: "Aqui em cima você alterna entre projetos e conversas em abas, acompanha atualizações automáticas do Kore e acessa seu perfil conectado ao site da comunidade.",
    bullets: [
      "Clique no ícone de perfil para entrar com seu Discord do site Kore.",
      "Quando sair uma versão nova no GitHub, o botão Atualizar aparece aqui.",
    ],
    selector: '[data-slot="titlebar-v2"]',
    pad: 4,
  },
  {
    id: "workspace",
    badge: "Passo 2 · Chat & Auto JB",
    title: "Projetos, sessões e Auto JB ativo",
    body: "Esta é sua área principal de trabalho. Abra qualquer projeto, inicie conversas e programe direto com o Kore — o Auto JB padrão já vem ativo no chat desde o primeiro uso.",
    bullets: [
      "Você pode editar ou desativar o Auto JB quando quiser em Configurações → Kore.",
      "Os temas ASCII e mascotes deixam o visual vivo sem atrapalhar a leitura.",
    ],
    selector: '[data-slot="home-panel"], [data-slot="session-chat-panel"], [data-component="new-session"]',
    pad: 8,
  },
  {
    id: "kore-pill",
    badge: "Passo 3 · Rede & Limite",
    title: "WARP automático e troca de IP",
    body: "O motor de rede do Kore fica rodando em segundo plano o tempo todo. Se o limite gratuito bater no meio de uma tarefa, ele detecta automaticamente e gira o IP via Cloudflare WARP ou Tor.",
    bullets: [
      "Clique no indicador Kore aqui no canto ou aperte Ctrl+Shift+K para abrir o painel de rede.",
      "Escolha entre WARP isolado, Tor, Proxy Custom ou Relay automático.",
    ],
    selector: ".kore-prism-pill",
    pad: 8,
  },
  {
    id: "tokens-hud",
    badge: "Passo 4 · Métricas ao vivo",
    title: "Contador de tokens em tempo real",
    body: "Aqui no canto direito você acompanha sua velocidade (tok/s), taxa de cache e total de tokens usados hoje. Esses tokens também contam para subir o nível do seu perfil na comunidade Kore.",
    selector: ".kore-prism-hud",
    pad: 8,
  },
  {
    id: "plugins-skills",
    badge: "Passo 5 · Plugins & 415 Skills",
    title: "Instale e publique seus próprios plugins",
    body: "Em Configurações → Plugins você baixa extensões da comunidade com 1 clique, e em Configurações → Skills já tem 415 skills offline prontas para ativar.",
    bullets: [
      "Quer publicar seu próprio plugin? Entre em kore-plugins.vercel.app com seu Discord, clique em Publicar plugin e cole o link do seu repositório GitHub.",
      "Seus plugins aparecem automaticamente no seu perfil e na loja dentro do Kore.",
    ],
    actions: [
      {
        label: "Publicar plugin no site",
        href: "https://kore-plugins.vercel.app/?publish=1",
        variant: "outline",
      },
    ],
  },
  {
    id: "badges-giveaways",
    badge: "Passo 6 · Badges & Sorteios",
    title: "Suba de nível nas badges e participe de sorteios",
    body: "Seu perfil no site Kore acumula badges conforme você usa tokens, publica plugins e recebe curtidas da comunidade — liberando banner animado, avatar animado e cor personalizada no nome.",
    bullets: [
      "Quanto maior o nível da sua badge no perfil Kore, mais chances e benefícios você terá nos futuros sorteios da comunidade!",
      "Conecte sua conta na aba Perfil para exibir seu banner, avatar e conquistas dentro do app.",
    ],
    actions: [
      {
        label: "Abrir site da comunidade",
        href: "https://kore-plugins.vercel.app/",
        variant: "outline",
      },
    ],
  },
  {
    id: "support-donate",
    badge: "Passo 7 · Apoie o Kore",
    title: "Projeto gratuito, comunidade e doações via ZPay",
    body: "O Kore é gratuito e mantido para a comunidade. Se o projeto te ajuda no dia a dia, você pode apoiar o desenvolvimento fazendo uma doação via ZPay e entrar no nosso servidor do Discord.",
    bullets: [
      "Precisou de ajuda ou achou um bug? Use o menu Ajuda → Fórum de suporte ou Relatar um bug.",
      "Toda contribuição via ZPay ajuda a manter a infraestrutura, atualizações e sorteios.",
    ],
    actions: [
      {
        label: "Apoiar via ZPay",
        href: "https://zpaysolution.com/donate/ryanzaaada",
        variant: "contrast",
      },
      {
        label: "Entrar no Discord",
        href: "https://discord.gg/codenexus",
        variant: "outline",
      },
    ],
  },
] as const

const KoreAnimatedMascot: Component<{ size?: number }> = (props) => {
  const size = () => props.size ?? 74
  return (
    <div class="kore-tour-mascot" style={{ width: `${size()}px`, height: `${size()}px` }} aria-hidden="true">
      <div class="kore-tour-mascot-glow" />
      <svg viewBox="0 0 120 120" width={size()} height={size()} class="kore-tour-mascot-svg">
        <path
          d="M60 12 C69 12 75 18 80 27 L104 70 C112 85 103 102 86 102 L34 102 C17 102 8 85 16 70 L40 27 C45 18 51 12 60 12 Z"
          fill="#22c59e"
        />
        <g class="kore-tour-eye kore-tour-eye-left">
          <rect
            x="40"
            y="60"
            width="17"
            height="27"
            rx="8.5"
            transform="rotate(-10 48.5 73.5)"
            fill="#f4f7f6"
          />
        </g>
        <g class="kore-tour-eye kore-tour-eye-right">
          <rect
            x="71"
            y="63"
            width="16"
            height="27"
            rx="8"
            transform="rotate(14 79 76.5)"
            fill="#f4f7f6"
          />
        </g>
      </svg>
    </div>
  )
}

function findSpotlightRect(selector?: string, pad = 6): SpotlightRect | null {
  if (!selector || typeof document === "undefined") return null
  const candidates = document.querySelectorAll<HTMLElement>(selector)
  for (const el of candidates) {
    if (el.offsetParent === null && getComputedStyle(el).position !== "fixed") continue
    const cs = getComputedStyle(el)
    if (cs.display === "none" || cs.visibility === "hidden" || Number.parseFloat(cs.opacity) === 0) continue
    const r = el.getBoundingClientRect()
    if (r.width < 12 || r.height < 12) continue
    if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue
    const top = Math.max(0, Math.round(r.top - pad))
    const left = Math.max(0, Math.round(r.left - pad))
    const right = Math.min(window.innerWidth, Math.round(r.right + pad))
    const bottom = Math.min(window.innerHeight, Math.round(r.bottom + pad))
    if (right - left < 12 || bottom - top < 12) continue
    return {
      top,
      left,
      width: right - left,
      height: bottom - top,
    }
  }
  return null
}

export const KoreTutorialOverlay: Component = () => {
  // phase: "closed" | "welcome" | "tour"
  const [phase, setPhase] = createSignal<"closed" | "welcome" | "tour">("closed")
  const [stepIdx, setStepIdx] = createSignal(0)
  const [rect, setRect] = createSignal<SpotlightRect | null>(null)
  const [vw, setVw] = createSignal(typeof window !== "undefined" ? window.innerWidth : 1280)
  const [vh, setVh] = createSignal(typeof window !== "undefined" ? window.innerHeight : 800)

  const currentStep = createMemo(() => STEPS[stepIdx()] ?? STEPS[0]!)
  const isLast = () => stepIdx() >= STEPS.length - 1

  const markSeen = (value: "done" | "skipped") => {
    try {
      localStorage.setItem(TUTORIAL_STORAGE_KEY, value)
    } catch {
      // ignore storage errors
    }
  }

  const closeAndSkip = () => {
    markSeen("skipped")
    setPhase("closed")
  }

  const finishTour = () => {
    markSeen("done")
    setPhase("closed")
  }

  const startTour = () => {
    setStepIdx(0)
    setPhase("tour")
  }

  const nextStep = () => {
    if (isLast()) {
      finishTour()
      return
    }
    setStepIdx((i) => Math.min(STEPS.length - 1, i + 1))
  }

  const prevStep = () => {
    setStepIdx((i) => Math.max(0, i - 1))
  }

  const syncRect = () => {
    setVw(window.innerWidth)
    setVh(window.innerHeight)
    if (phase() !== "tour") {
      setRect(null)
      return
    }
    const step = currentStep()
    setRect(findSpotlightRect(step.selector, step.pad ?? 6))
  }

  createEffect(() => {
    phase()
    stepIdx()
    if (typeof window === "undefined") return
    syncRect()
    const t = window.setTimeout(syncRect, 120)
    onCleanup(() => window.clearTimeout(t))
  })

  onMount(() => {
    try {
      const seen = localStorage.getItem(TUTORIAL_STORAGE_KEY)
      if (!seen) {
        let attempts = 0
        let settleTimer: number | undefined
        const waitReady = window.setInterval(() => {
          attempts += 1
          const titlebar = document.querySelector<HTMLElement>('[data-slot="titlebar-v2"]')
          const ready = Boolean(titlebar && titlebar.getBoundingClientRect().width > 200)
          if (ready || attempts >= 40) {
            window.clearInterval(waitReady)
            settleTimer = window.setTimeout(() => {
              setPhase("welcome")
            }, 600)
          }
        }, 300)
        onCleanup(() => {
          window.clearInterval(waitReady)
          if (settleTimer) window.clearTimeout(settleTimer)
        })
      }
    } catch {
      // ignore
    }

    const onOpen = () => {
      setStepIdx(0)
      setPhase("welcome")
    }
    const onResize = () => syncRect()
    const onKey = (e: KeyboardEvent) => {
      if (phase() === "closed") return
      if (e.key === "Escape") {
        e.preventDefault()
        closeAndSkip()
      } else if (phase() === "tour" && (e.key === "ArrowRight" || e.key === "Enter")) {
        e.preventDefault()
        nextStep()
      } else if (phase() === "tour" && e.key === "ArrowLeft") {
        e.preventDefault()
        prevStep()
      }
    }

    window.addEventListener("kore:open-tutorial", onOpen)
    window.addEventListener("resize", onResize)
    window.addEventListener("scroll", onResize, true)
    window.addEventListener("keydown", onKey)
    onCleanup(() => {
      window.removeEventListener("kore:open-tutorial", onOpen)
      window.removeEventListener("resize", onResize)
      window.removeEventListener("scroll", onResize, true)
      window.removeEventListener("keydown", onKey)
    })
  })

  const cardStyle = createMemo(() => {
    const r = rect()
    if (!r || phase() !== "tour") return undefined
    const cardW = 420
    const cardH = 300
    const margin = 18
    const W = vw()
    const H = vh()

    // Prefer below the highlighted element, otherwise above, otherwise centered
    let top = r.top + r.height + margin
    if (top + cardH > H - margin) {
      top = r.top - cardH - margin
    }
    if (top < margin) {
      top = Math.max(margin, Math.round((H - cardH) / 2))
    }

    let left = r.left + Math.round((r.width - cardW) / 2)
    left = Math.max(margin, Math.min(W - cardW - margin, left))

    return {
      top: `${top}px`,
      left: `${left}px`,
      transform: "none",
    }
  })

  return (
    <Show when={phase() !== "closed"}>
      <Portal>
        <div class="kore-tour-root">
        {/* Only the card is a dialog: the theme paints dialog surfaces opaque. */}
        <Show
          when={phase() === "tour" && rect()}
          fallback={<div class="kore-tour-backdrop-full" />}
        >
          {(r) => (
            <>
              <div
                class="kore-tour-mask"
                style={{ top: "0px", left: "0px", width: "100vw", height: `${r().top}px` }}
              />
              <div
                class="kore-tour-mask"
                style={{
                  top: `${r().top + r().height}px`,
                  left: "0px",
                  width: "100vw",
                  height: `${Math.max(0, vh() - (r().top + r().height))}px`,
                }}
              />
              <div
                class="kore-tour-mask"
                style={{
                  top: `${r().top}px`,
                  left: "0px",
                  width: `${r().left}px`,
                  height: `${r().height}px`,
                }}
              />
              <div
                class="kore-tour-mask"
                style={{
                  top: `${r().top}px`,
                  left: `${r().left + r().width}px`,
                  width: `${Math.max(0, vw() - (r().left + r().width))}px`,
                  height: `${r().height}px`,
                }}
              />
              <div
                class="kore-tour-spotlight-ring"
                style={{
                  top: `${r().top}px`,
                  left: `${r().left}px`,
                  width: `${r().width}px`,
                  height: `${r().height}px`,
                }}
              />
            </>
          )}
        </Show>

        {/* Welcome prompt on first launch */}
        <Show when={phase() === "welcome"}>
          <div class="kore-tour-card kore-tour-card-center" role="dialog" aria-modal="true" aria-label="Tutorial do Kore" data-floating-overlay>
            <div class="kore-tour-welcome-head">
              <KoreAnimatedMascot size={82} />
              <span class="kore-tour-pill">BEM-VINDO AO KORE</span>
              <h2 class="kore-tour-title">Quer fazer um tour rápido pelo Kore?</h2>
              <p class="kore-tour-body">
                Eu te mostro em menos de 1 minuto como funciona a troca automática de IP, as 415 skills offline, como
                publicar plugins, subir de nível nas badges para futuros sorteios e apoiar o projeto.
              </p>
            </div>
            <div class="kore-tour-welcome-actions">
              <Button size="normal" variant="contrast" onClick={startTour}>
                Começar tutorial
              </Button>
              <Button size="normal" variant="ghost" onClick={closeAndSkip}>
                Agora não
              </Button>
            </div>
            <span class="kore-tour-hint">
              Você pode refazer este tutorial quando quiser em Configurações → Kore.
            </span>
          </div>
        </Show>

        {/* Guided step card */}
        <Show when={phase() === "tour"}>
          <div
            class="kore-tour-card"
            role="dialog"
            aria-modal="true"
            aria-label={currentStep().title}
            data-floating-overlay
            classList={{ "kore-tour-card-center": !rect() }}
            style={cardStyle()}
          >
            <div class="kore-tour-step-head">
              <KoreAnimatedMascot size={54} />
              <div class="kore-tour-step-meta">
                <span class="kore-tour-pill">{currentStep().badge}</span>
                <h3 class="kore-tour-title">{currentStep().title}</h3>
              </div>
              <button
                type="button"
                class="kore-tour-close"
                aria-label="Fechar tutorial"
                onClick={closeAndSkip}
              >
                ×
              </button>
            </div>

            <p class="kore-tour-body">{currentStep().body}</p>

            <Show when={currentStep().bullets && currentStep().bullets!.length > 0}>
              <ul class="kore-tour-bullets">
                {currentStep().bullets!.map((line) => (
                  <li>{line}</li>
                ))}
              </ul>
            </Show>

            <Show when={currentStep().actions && currentStep().actions!.length > 0}>
              <div class="kore-tour-extra-actions">
                {currentStep().actions!.map((act) =>
                  act.href ? (
                    <a
                      class="kore-tour-link-btn"
                      data-variant={act.variant ?? "outline"}
                      href={act.href}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {act.label}
                    </a>
                  ) : (
                    <Button size="small" variant={act.variant ?? "outline"} onClick={act.onClick}>
                      {act.label}
                    </Button>
                  ),
                )}
              </div>
            </Show>

            <div class="kore-tour-footer">
              <div class="kore-tour-dots" aria-hidden="true">
                {STEPS.map((s, idx) => (
                  <span
                    class="kore-tour-dot"
                    data-active={idx === stepIdx() ? "true" : "false"}
                    data-done={idx < stepIdx() ? "true" : "false"}
                    onClick={() => setStepIdx(idx)}
                  />
                ))}
              </div>

              <div class="kore-tour-nav">
                <Button size="small" variant="ghost" onClick={closeAndSkip}>
                  Pular
                </Button>
                <Show when={stepIdx() > 0}>
                  <Button size="small" variant="outline" onClick={prevStep}>
                    Voltar
                  </Button>
                </Show>
                <Button size="small" variant="contrast" onClick={nextStep}>
                  {isLast() ? "Concluir" : "Próximo"}
                </Button>
              </div>
            </div>
          </div>
        </Show>
      </div>
      </Portal>
    </Show>
  )
}
