import { For, type ComponentProps } from "solid-js"

export const LETTERS = [
  {
    cx: 27,
    weak: "",
    fill: "var(--icon-base)",
    stem: "M0 6h12v6h-12zM36 6h18v6h-18zM0 12h12v6h-12zM24 12h18v6h-18zM0 18h30v6h-30zM0 24h12v6h-12zM24 24h18v6h-18zM0 30h12v6h-12zM36 30h18v6h-18z",
  },
  {
    cx: 87,
    weak: "M72 24h30v6h-30z",
    fill: "var(--icon-base)",
    stem: "M60 6h54v6h-54zM60 12h12v6h-12zM102 12h12v6h-12zM60 18h12v6h-12zM102 18h12v6h-12zM60 24h12v6h-12zM102 24h12v6h-12zM60 30h54v6h-54z",
  },
  {
    cx: 147,
    weak: "",
    fill: "var(--icon-strong-base)",
    stem: "M120 6h54v6h-54zM120 12h12v6h-12zM162 12h12v6h-12zM120 18h54v6h-54zM120 24h12v6h-12zM144 24h18v6h-18zM120 30h12v6h-12zM156 30h18v6h-18z",
  },
  {
    cx: 207,
    weak: "M192 24h42v6h-42z",
    fill: "var(--icon-strong-base)",
    stem: "M180 6h54v6h-54zM180 12h12v6h-12zM222 12h12v6h-12zM180 18h54v6h-54zM180 24h12v6h-12zM180 30h54v6h-54z",
  },
] as const

export const Mark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 16 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M8 10L16 1V8L12 14Z" fill="var(--icon-weak-base)" />
      <path d="M0 0H4V8L11 0H16L8 10L16 20H11L4 12V20H0Z" fill="var(--icon-strong-base)" />
    </svg>
  )
}

export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 80 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g transform="scale(5)">
        <path d="M8 10L16 1V8L12 14Z" fill="var(--icon-base)" />
        <path d="M0 0H4V8L11 0H16L8 10L16 20H11L4 12V20H0Z" fill="var(--icon-strong-base)" />
      </g>
    </svg>
  )
}

export const Logo = (props: { class?: string }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 234 42"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <For each={LETTERS}>
        {(letter) => (
          <g>
            <path d={letter.weak} fill="var(--icon-weak-base)" />
            <path d={letter.stem} fill={letter.fill} />
          </g>
        )}
      </For>
    </svg>
  )
}
