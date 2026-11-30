"use client"

/* avoid-ai-design-ignore: SD4 existing reading views keep their established label style */

import * as React from "react"

import { MarkdownContent } from "@/components/markdown-content"
import type { ResolvedArtifactContent } from "@/lib/ai/artifacts/schemas"
import type { Artifact } from "@/modules/workspace/types"
import { EvidenceRef, type Evidence } from "./artifact-evidence"
import { FlashcardsViewer } from "./flashcards-viewer"
import { QuizViewer } from "./quiz-viewer"

export { EvidenceRef } from "./artifact-evidence"

type SectionLink = { id: string; label: string }

function SectionCard({
  id,
  eyebrow,
  title,
  evidence,
  onOpenSource,
  children,
}: {
  id: string
  eyebrow?: string
  title?: string
  evidence?: Evidence
  onOpenSource?: (sourceId: string) => void
  children: React.ReactNode
}) {
  return (
    <section
      id={id}
      className="grid gap-2 rounded-3xl border border-foreground/10 bg-card/70 p-4 scroll-mt-24"
    >
      {eyebrow || title ? (
        <div className="grid gap-0.5">
          {eyebrow ? (
            <span className="text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
              {eyebrow}
            </span>
          ) : null}
          {title ? (
            <h4 className="font-heading text-sm font-semibold tracking-tight">
              {title}
            </h4>
          ) : null}
        </div>
      ) : null}
      {children}
      {evidence ? (
        <div className="pt-1">
          <EvidenceRef evidence={evidence} onOpenSource={onOpenSource} />
        </div>
      ) : null}
    </section>
  )
}

export function artifactSections(artifact: Artifact): SectionLink[] {
  const content = artifact.structuredContent
  if (content) {
    if ("keyPoints" in content) {
      return [
        { id: "overview", label: "Overview" },
        ...content.keyPoints.map((point, index) => ({
          id: `point-${index}`,
          label: `Key point ${index + 1}`,
        })),
      ]
    }
    // Cards and questions use their own immersive viewers with internal navigation.
    if ("cards" in content || "questions" in content) return []
    if ("sections" in content) {
      return content.sections.map((section, index) => ({
        id: `section-${index}`,
        label: section.title,
      }))
    }
    if ("terms" in content) {
      return content.terms.map((term, index) => ({
        id: `term-${index}`,
        label: term.term,
      }))
    }
    if ("centralTopic" in content) {
      return [{ id: "map-overview", label: "Map" }]
    }
  }

  return [...artifact.content.matchAll(/^#{1,3}\s+(.+)$/gm)].map((match) => ({
    id: `markdown-${artifact.content.slice(0, match.index).split("\n").length - 1}`,
    label: match[1].trim(),
  }))
}

function SummaryView({
  content,
  artifactId,
  onOpenSource,
}: {
  content: Extract<ResolvedArtifactContent, { keyPoints: unknown }>
  artifactId: string
  onOpenSource?: (sourceId: string) => void
}) {
  return (
    <div className="grid gap-3">
      <SectionCard
        id={`${artifactId}-overview`}
        eyebrow="Briefing"
        title="Overview"
      >
        <MarkdownContent content={content.overview} />
      </SectionCard>
      {content.keyPoints.map((point, index) => (
        <SectionCard
          key={index}
          id={`${artifactId}-point-${index}`}
          eyebrow={`Key point ${index + 1}`}
          evidence={point}
          onOpenSource={onOpenSource}
        >
          <MarkdownContent content={point.text} />
        </SectionCard>
      ))}
    </div>
  )
}

function StudyGuideView({
  content,
  artifactId,
  onOpenSource,
}: {
  content: Extract<ResolvedArtifactContent, { sections: unknown }>
  artifactId: string
  onOpenSource?: (sourceId: string) => void
}) {
  return (
    <div className="grid gap-3">
      {content.sections.map((section, index) => (
        <SectionCard
          key={index}
          id={`${artifactId}-section-${index}`}
          eyebrow={`Section ${index + 1}`}
          title={section.title}
          evidence={section}
          onOpenSource={onOpenSource}
        >
          <MarkdownContent content={section.content} />
        </SectionCard>
      ))}
    </div>
  )
}

function GlossaryView({
  content,
  artifactId,
  onOpenSource,
}: {
  content: Extract<ResolvedArtifactContent, { terms: unknown }>
  artifactId: string
  onOpenSource?: (sourceId: string) => void
}) {
  return (
    <div className="grid gap-4">
      <div className="grid place-items-center rounded-3xl border border-chart-2/20 bg-chart-2/5 px-4 py-5 text-center">
        <div className="grid gap-0.5">
          <span className="text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
            Glossary
          </span>
          <span className="font-heading text-base font-semibold tracking-tight">
            Key terms from your sources
          </span>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {content.terms.map((term, index) => (
          <SectionCard
            key={index}
            id={`${artifactId}-term-${index}`}
            eyebrow={`Term ${index + 1}`}
            evidence={term}
            onOpenSource={onOpenSource}
          >
            <div className="grid gap-1.5 pl-3">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <h4 className="font-heading text-sm font-semibold tracking-tight">
                  {term.term}
                </h4>
                {term.importance ? (
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">
                    {term.importance}
                  </span>
                ) : null}
              </div>
              <MarkdownContent content={term.definition} className="text-[12px]" />
              {term.contextualExplanation ? (
                <MarkdownContent
                  content={term.contextualExplanation}
                  className="text-[11px] text-muted-foreground"
                />
              ) : null}
              {term.examples?.length ? (
                <div className="flex flex-wrap gap-1">
                  {term.examples.map((example, exampleIndex) => (
                    <span
                      key={`${artifactId}-term-${index}-example-${exampleIndex}`}
                      className="rounded-lg border border-foreground/10 bg-muted/40 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                    >
                      {example}
                    </span>
                  ))}
                </div>
              ) : null}
              {term.relatedTerms?.length ? (
                <p className="text-[10px] text-muted-foreground">
                  Related: {term.relatedTerms.join(", ")}
                </p>
              ) : null}
            </div>
          </SectionCard>
        ))}
      </div>
    </div>
  )
}

export function StructuredArtifactView({
  artifact,
  onOpenSource,
}: {
  artifact: Artifact
  onOpenSource?: (sourceId: string) => void
}) {
  const content = artifact.structuredContent
  if (!content) return null

  const loading =
    artifact.status === "PENDING" ||
    artifact.status === "PROCESSING" ||
    artifact.status === "GENERATING"

  if ("keyPoints" in content) {
    return (
      <SummaryView
        content={content}
        artifactId={artifact.id}
        onOpenSource={onOpenSource}
      />
    )
  }
  if ("cards" in content) {
    return (
      <FlashcardsViewer
        key={artifact.id}
        content={content}
        artifactId={artifact.id}
        onOpenSource={onOpenSource}
        loading={loading}
      />
    )
  }
  if ("questions" in content) {
    return (
      <QuizViewer
        key={artifact.id}
        content={content}
        artifactId={artifact.id}
        onOpenSource={onOpenSource}
        loading={loading}
      />
    )
  }
  if ("sections" in content) {
    return (
      <StudyGuideView
        content={content}
        artifactId={artifact.id}
        onOpenSource={onOpenSource}
      />
    )
  }
  if ("terms" in content) {
    return (
      <GlossaryView
        content={content}
        artifactId={artifact.id}
        onOpenSource={onOpenSource}
      />
    )
  }
  // Mind maps render through MindMapCanvas in the artifact viewer.
  return null
}

