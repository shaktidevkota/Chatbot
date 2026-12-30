export class ProviderUnavailableError extends Error {
  constructor(provider) {
    super(`${provider} provider is unavailable.`);
    this.name = 'ProviderUnavailableError';
    this.provider = provider;
  }
}

async function requestJson(fetchImpl, url, options, timeoutMs, provider) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  timeout.unref?.();

  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal });
    if (!response.ok) {
      throw new ProviderUnavailableError(provider);
    }

    return await response.json();
  } catch (error) {
    if (error instanceof ProviderUnavailableError) {
      throw error;
    }

    throw new ProviderUnavailableError(provider);
  } finally {
    clearTimeout(timeout);
  }
}

export async function getOllamaModels(config, fetchImpl = fetch) {
  try {
    const result = await requestJson(
      fetchImpl,
      `${config.ollamaBaseUrl}/api/tags`,
      { method: 'GET' },
      config.aiTimeoutMs,
      'Ollama'
    );

    return {
      available: true,
      models: Array.isArray(result.models)
        ? result.models
          .filter((model) => model && typeof model.name === 'string')
          .map((model) => ({ name: model.name, size: model.size }))
        : []
    };
  } catch {
    return { available: false, models: [] };
  }
}

export async function createEmbeddings(texts, config, fetchImpl = fetch) {
  const result = await requestJson(
    fetchImpl,
    `${config.ollamaBaseUrl}/api/embed`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.ollamaEmbeddingModel,
        input: texts
      })
    },
    config.aiTimeoutMs,
    'Ollama'
  );

  if (
    !Array.isArray(result?.embeddings) ||
    result.embeddings.length !== texts.length ||
    result.embeddings.some((embedding) =>
      !Array.isArray(embedding) ||
      embedding.length === 0 ||
      embedding.some((value) => !Number.isFinite(value))
    )
  ) {
    throw new ProviderUnavailableError('Ollama');
  }

  return result.embeddings;
}

export async function generateWithProvider({
  provider,
  model,
  messages,
  config,
  fetchImpl = fetch
}) {
  if (provider === 'ollama') {
    const result = await requestJson(
      fetchImpl,
      `${config.ollamaBaseUrl}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model || config.ollamaModel,
          messages,
          stream: false,
          options: { temperature: 0.2 }
        })
      },
      config.aiTimeoutMs,
      'Ollama'
    );
    const content = result?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new ProviderUnavailableError('Ollama');
    }

    return {
      reply: content.trim(),
      provider: 'ollama',
      model: model || config.ollamaModel
    };
  }

  if (provider === 'openrouter') {
    if (!config.openRouterApiKey) {
      throw new ProviderUnavailableError('OpenRouter');
    }

    const selectedModel = model || config.openRouterModel;
    const result = await requestJson(
      fetchImpl,
      'https://openrouter.ai/api/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.openRouterApiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ model: selectedModel, messages })
      },
      config.aiTimeoutMs,
      'OpenRouter'
    );
    const content = result?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new ProviderUnavailableError('OpenRouter');
    }

    return {
      reply: content.trim(),
      provider: 'openrouter',
      model: selectedModel
    };
  }

  throw new ProviderUnavailableError('Selected');
}
