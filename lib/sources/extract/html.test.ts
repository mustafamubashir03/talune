import { describe, expect, it } from "vitest"

import {
  dedupeBoilerplateLines,
  headingAnchor,
  htmlToText,
} from "@/lib/sources/extract/html"

describe("htmlToText", () => {
  it("keeps headings, lists, tables, code and links while dropping boilerplate", () => {
    const html = `
      <html>
        <head><title>Install guide</title><script>tracker()</script></head>
        <body>
          <nav role="navigation"><a href="/private">Private nav link</a></nav>
          <main>
            <h1>Install</h1>
            <p>Use the <a href="https://example.com/docs/start">quick start</a>.</p>
            <h2>Options</h2>
            <ul><li>First option</li><li>Second option</li></ul>
            <table>
              <tr><th>Key</th><th>Value</th></tr>
              <tr><td>Region</td><td>EU</td></tr>
            </table>
            <pre><code>const ready = true</code></pre>
            <div class="cookie-banner">Accept cookies to continue</div>
          </main>
        </body>
      </html>
    `

    const result = htmlToText(html, { baseUrl: "https://example.com" })

    expect(result.title).toBe("Install guide")
    expect(result.headings).toEqual(["Install", "Options"])
    expect(result.text).toContain("# Install")
    expect(result.text).toContain("# Options")
    expect(result.text).toContain("[quick start](https://example.com/docs/start)")
    expect(result.text).toContain("- First option")
    expect(result.text).toContain("Key | Value")
    expect(result.text).toContain("```\nconst ready = true\n```")
    expect(result.text).not.toContain("tracker()")
    expect(result.text).not.toContain("Private nav link")
    expect(result.text).not.toContain("Accept cookies")
    expect(result.links).toContainEqual({
      text: "quick start",
      url: "https://example.com/docs/start",
    })
  })

  it("does not discard meaningful repeated content", () => {
    const result = htmlToText(`
      <main>
        <h1>Results</h1>
        <p>Revenue 2024</p>
        <p>Revenue 2024</p>
        <p>See the <a href="#anchor">anchor</a> above.</p>
      </main>
    `)

    expect(result.text.match(/Revenue 2024/g)).toHaveLength(2)
    expect(result.links).toHaveLength(0)
  })
})

describe("dedupeBoilerplateLines", () => {
  it("keeps one copy of repeated boilerplate but preserves ordinary duplicates", () => {
    const result = dedupeBoilerplateLines([
      "Cookie settings",
      "Revenue 2024",
      "Cookie settings",
      "Revenue 2024",
      "Cookie settings",
    ])

    expect(result).toEqual(["Cookie settings", "Revenue 2024", "Revenue 2024"])
  })
})

describe("headingAnchor", () => {
  it("is deterministic and normalizes heading paths", () => {
    expect(headingAnchor(["Install", "Options"])).toBe("install-options")
    expect(headingAnchor(["Ünïcode Guide!", "API"])).toBe("unicode-guide-api")
    expect(headingAnchor([])).toBe("section")
    expect(headingAnchor(["Install", "Options"])).toBe(
      headingAnchor(["Install", "Options"])
    )
  })
})
