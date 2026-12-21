import * as React from "react"

export function GoogleIcon(props: React.ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="currentColor"
      {...props}
    >
      <path d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.42-1.67 4.16-5.27 4.16-3.17 0-5.76-2.62-5.76-5.86s2.59-5.86 5.76-5.86c1.8 0 3.01.77 3.7 1.43l2.52-2.43C16.97 3.97 14.77 3 12.17 3 6.99 3 2.8 7.19 2.8 12.38s4.19 9.38 9.37 9.38c5.41 0 9-3.8 9-9.16 0-.62-.07-1.09-.15-1.5Z" />
    </svg>
  )
}
