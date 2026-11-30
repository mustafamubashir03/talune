import { Prisma } from "../generated/prisma/client"

import type { RecentChatMessage } from "./ai/rag-chat"
import type { ChatCitation, ChatMessageItem } from "./chat-types"
import { prisma } from "./prisma"

export async function getRecentConversationMessages(conversationId: string, limit = 6): Promise<RecentChatMessage[]> {
    const messages = await prisma.message.findMany({
        where: { conversationId },
        orderBy: { createdAt: "desc" },
        take: limit,
        select: {
            role: true,
            content: true
        }
    })
    return messages.reverse() satisfies RecentChatMessage[]
}

const conversationSelect = {
    id: true,
    workspaceId: true,
    title: true,
    createdAt: true,
} as const

export async function getOrCreateWorkspaceConversation(workspaceId: string) {
    return prisma.conversation.upsert({
        where: { workspaceId },
        create: { workspaceId, title: "Chat" },
        update: {},
        select: conversationSelect
    })
}

function isChatCitation(value: unknown): value is ChatCitation {
    if (!value || typeof value !== "object") return false
    const citation = value as Record<string, unknown>
    return (
        typeof citation.refId === "string" &&
        typeof citation.sourceId === "string" &&
        typeof citation.sourceTitle === "string" &&
        typeof citation.chunkIndex === "number" &&
        typeof citation.excerpt === "string"
    )
}

function serializeCitations(value: Prisma.JsonValue | null): ChatCitation[] | null {
    if (!Array.isArray(value)) return null
    const citations = value.filter(isChatCitation)
    return citations.length > 0 ? citations : null
}

function serializeMessage(message: {
    id: string
    role: "USER" | "ASSISTANT"
    content: string
    citations: Prisma.JsonValue | null
    createdAt: Date
}): ChatMessageItem {
    return {
        id: message.id,
        role: message.role,
        content: message.content,
        citations: serializeCitations(message.citations),
        createdAt: message.createdAt.toISOString(),
    }
}

export async function createChatMessage(input: {
    conversationId: string
    role: "USER" | "ASSISTANT"
    content: string
    citations?: ChatCitation[] | null
}): Promise<ChatMessageItem> {
    const message = await prisma.message.create({
        data: {
            conversationId: input.conversationId,
            role: input.role,
            content: input.content,
            citations: input.citations?.length
                ? (input.citations as unknown as Prisma.InputJsonValue)
                : Prisma.JsonNull,
        },
    })

    return serializeMessage(message)
}

export async function listConversationMessages(conversationId: string): Promise<ChatMessageItem[]> {
    const messages = await prisma.message.findMany({
        where: { conversationId },
        orderBy: { createdAt: "asc" },
    })

    return messages.map(serializeMessage)
}

export async function clearConversationMessages(conversationId: string) {
    return prisma.message.deleteMany({ where: { conversationId } })
}
