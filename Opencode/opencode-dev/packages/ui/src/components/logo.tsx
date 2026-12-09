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
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M36 14C42 4 58 4 64 14L89 58C95 69 87 82 74 82H26C13 82 5 69 11 58L36 14Z"
        fill="#22b99a"
      />
      <rect x="35" y="48" width="15" height="23" rx="7.5" transform="rotate(-8 42.5 59.5)" fill="#f5f7f8" />
      <rect x="63" y="51" width="14" height="22" rx="7" transform="rotate(14 70 62)" fill="#f5f7f8" />
    </svg>
  )
}

export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M36 14C42 4 58 4 64 14L89 58C95 69 87 82 74 82H26C13 82 5 69 11 58L36 14Z"
        fill="#22b99a"
      />
      <rect x="35" y="48" width="15" height="23" rx="7.5" transform="rotate(-8 42.5 59.5)" fill="#f5f7f8" />
      <rect x="63" y="51" width="14" height="22" rx="7" transform="rotate(14 70 62)" fill="#f5f7f8" />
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
