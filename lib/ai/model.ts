import { VoyageEmbeddings } from "@langchain/mongodb";
import { ChatOpenRouter } from "@langchain/openrouter"

const EMBEDDING_MODEL = "voyage-4-large"
/**
 * Free-tier default (per project constraint: OpenRouter free only).
 * A specific free model is used rather than the `openrouter/free` router,
 * because the router drops complex structured-output schemas (returns {}).
 * This model declares `structured_outputs` and a 1M-token context.
 * CHAT_MODEL can override it with any model the configured key can use.
 */
const DEFAULT_CHAT_MODEL = "nvidia/nemotron-3.5-lightning:free"
/**
 * Bounded output budget. OpenRouter's credits gate rejects requests whose
 * maximum possible cost exceeds the key's balance (weight_exceeds_budget /
 * HTTP 402). Unbounded max_tokens therefore breaks generation on free-tier
 * keys. Every generation call must use an explicit, bounded budget.
 */
const DEFAULT_MAX_TOKENS = 4096
const VOYAGE_API_BASE_PATH = "https://api.voyageai.com/v1"

type EmbeddingInputType = "document" | "query"

let chatModel: ChatOpenRouter | null = null

export function getOpenRouterApiKey() {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim()
    if (!apiKey) {
        throw new Error("OPENROUTER_API_KEY is not configured")
    }
    return apiKey
}

export function getChatModelName() {
    return process.env.CHAT_MODEL?.trim() || DEFAULT_CHAT_MODEL
}

/** Fresh chat model with an explicit output-token budget (not cached). */
export function createChatModel(options: { maxTokens?: number; model?: string } = {}) {
    return new ChatOpenRouter({
        apiKey: getOpenRouterApiKey(),
        model: options.model ?? getChatModelName(),
        maxTokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
    })
}

export function getDefaultMaxTokens() {
    return DEFAULT_MAX_TOKENS
}
const embeddingModels = new Map<EmbeddingInputType | undefined, VoyageEmbeddings>()

export async function getChatModel() {
    if (!chatModel) {
        const apiKey = process.env.OPENROUTER_API_KEY?.trim()
        if (!apiKey) {
            throw new Error("OPENROUTER_API_KEY is not configured")
        }

        chatModel = new ChatOpenRouter({
            apiKey,
            model: getChatModelName(),
            maxTokens: DEFAULT_MAX_TOKENS,
        })
    }
    return chatModel
}

function getEmbeddingConfig() {
    const configuredEndpoint = process.env.EMBEDDING_MODEL_END_POINT?.trim()

    if (configuredEndpoint) {
        const apiKey = process.env.EMBEDDING_MODEL_API_KEY?.trim()
        if (!apiKey) {
            throw new Error("EMBEDDING_MODEL_API_KEY is not configured")
        }

        const endpoint = configuredEndpoint
            .replace(/^https?:\/\//, "")
            .replace(/\/+$/, "")
        const basePath = endpoint.endsWith("/v1")
            ? `https://${endpoint}`
            : `https://${endpoint}/v1`

        return { apiKey, basePath }
    }

    const apiKey = process.env.VOYAGE_API_KEY?.trim()
    if (!apiKey) {
        throw new Error("VOYAGE_API_KEY is not configured")
    }

    return { apiKey, basePath: VOYAGE_API_BASE_PATH }
}

export async function getEmbeddingModel(inputType?: EmbeddingInputType) {
    if (!embeddingModels.has(inputType)) {
        const { apiKey, basePath } = getEmbeddingConfig()
        embeddingModels.set(inputType, new VoyageEmbeddings({
            apiKey,
            basePath,
            modelName: EMBEDDING_MODEL,
            inputType,
        }))
    }

    return embeddingModels.get(inputType)!
}

