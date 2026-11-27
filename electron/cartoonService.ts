import type {
  AiCartoonProviderId,
  AiCartoonSettings,
  AiCartoonStyleId,
  CartoonizeRequest,
  CartoonizeResponse,
} from '../src/shared/types';

const REQUEST_TIMEOUT_MS = 90_000;

const PROVIDER_DEFAULTS: Record<AiCartoonProviderId, { baseUrl: string; model: string }> = {
  volcengine: {
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seedream-5-0-260128',
  },
  dashscope: {
    baseUrl: 'https://dashscope.aliyuncs.com',
    model: 'qwen-image-3.0-pro',
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: 'gemini-nano-banana-2.1',
  },
  openai_compat: {
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'gpt-image-1',
  },
};

const STYLE_PROMPTS_EN: Record<AiCartoonStyleId, string> = {
  chibi_sticker:
    'Style: cute die-cut vinyl chibi sticker illustration, clean bold dark outlines, vibrant pastel cel-shading, kawaii expressive eyes, crisp silhouette.',
  clay_toy:
    'Style: adorable 3D matte polymer clay blind-box chibi figurine, soft studio lighting, smooth rounded proportions, tactile toy texture.',
  anime_cute:
    'Style: modern Japanese moe anime chibi character sprite, crisp anime lineart, glossy expressive eyes, lively clean cel shading.',
  pixel_sprite:
    'Style: crisp 16-bit/32-bit retro pixel art chibi game sprite, clean sharp pixel edges, cohesive vibrant palette, no fuzzy anti-aliasing.',
};

const STYLE_PROMPTS_ZH: Record<AiCartoonStyleId, string> = {
  chibi_sticker:
    '画风：可爱的模切贴纸风Q版插画，粗细利落的深色描边，明快清爽的赛璐璐平涂上色，灵动萌系大眼，轮廓干脆。',
  clay_toy:
    '画风：软萌的3D磨砂黏土盲盒手办质感，柔和棚拍光效，圆润Q版比例，细腻的玩具材质感。',
  anime_cute:
    '画风：精致日系萌系二次元Q版立绘，干净利落的动漫线稿，通透有神的大眼睛，清新明快的日漫赛璐璐上色。',
  pixel_sprite:
    '画风：精致复古的16-bit/32-bit像素风Q版游戏小人，清晰锐利的像素边缘，和谐鲜亮的配色，不要抗锯齿模糊。',
};

function buildCartoonPrompt(style: AiCartoonStyleId, useChinese: boolean): string {
  if (useChinese) {
    return [
      '将参考照片中的人物或主体重绘为一个超可爱的完整全身二头身Q版桌面宠物小人。',
      '严格保留主体辨识度：保留人物的发型、发色、眼镜、五官神态与表情特点，以及主要服装配色和配饰特征。',
      '构图要求：完整全身正面微侧站姿（从头顶到鞋子完整露出，不要裁切任何部位），人物居中且四周留有舒适空白边距。',
      '背景要求：纯白色（#FFFFFF）绝对纯色平坦背景，无地面投影、无底座、无文字、无任何背景杂物，边缘干净利落便于直接抠图做贴纸。',
      STYLE_PROMPTS_ZH[style],
    ].join('');
  }

  return [
    'Redraw the person or subject from the reference photo into an adorable full-body standing 2-head-tall chibi desktop pet character.',
    'Strict subject fidelity: preserve the recognizable hairstyle, hair color, glasses, facial features, expression, pose vibe, and main clothing colors or accessories.',
    'Composition: show the entire character from head to shoes centered with comfortable margins around the body, facing slightly forward, nothing cropped.',
    'Background: solid pure white (#FFFFFF) flat seamless background, completely empty with NO ground shadow, NO pedestal, NO text, and NO scenery, clean outer edges ready for sticker cutout.',
    STYLE_PROMPTS_EN[style],
  ].join(' ');
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl.trim());
  if (!match) return null;
  return { mimeType: match[1], base64: match[2] };
}

function extractErrorMessage(rawText: string, status: number): string {
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { message?: string; code?: string };
      message?: string;
      code?: string;
    };
    const msg = parsed?.error?.message || parsed?.message;
    if (msg) {
      if (status === 401 || status === 403) {
        return `API Key 无效或无权限 (${status})：${msg}`;
      }
      if (status === 404) {
        return `模型或接口地址不存在 (${status})：${msg}`;
      }
      if (status === 429) {
        return `请求过于频繁或额度不足 (429)：${msg}`;
      }
      return `AI 服务返回错误 (${status})：${msg}`;
    }
  } catch {
    // ignore JSON parse failure
  }
  if (status === 401 || status === 403) return `API Key 无效或无权限 (${status})`;
  if (status === 404) return `模型或接口地址不存在 (${status})`;
  if (status === 429) return '请求过于频繁或额度已用完 (429)';
  return `AI 服务请求失败 (${status})`;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonPost(
  url: string,
  headers: Record<string, string>,
  body: unknown
): Promise<{ status: number; ok: boolean; text: string }> {
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, ok: res.ok, text };
}

async function downloadImageUrlToDataUrl(url: string): Promise<string> {
  if (url.startsWith('data:image/')) return url;
  const res = await fetchWithTimeout(url, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`下载生成图片失败 (${res.status})`);
  }
  const contentType = (res.headers.get('content-type') || 'image/png').split(';')[0].trim();
  const mimeType = contentType.startsWith('image/') ? contentType : 'image/png';
  const buf = Buffer.from(await res.arrayBuffer());
  return `data:${mimeType};base64,${buf.toString('base64')}`;
}

async function extractOpenAiStyleImage(json: unknown): Promise<string | null> {
  if (!json || typeof json !== 'object') return null;
  const obj = json as Record<string, unknown>;
  const dataArr = Array.isArray(obj.data) ? obj.data : [];
  for (const item of dataArr) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.b64_json === 'string' && entry.b64_json.length > 0) {
      return `data:image/png;base64,${entry.b64_json}`;
    }
    if (typeof entry.url === 'string' && entry.url.length > 0) {
      return downloadImageUrlToDataUrl(entry.url);
    }
  }
  const imagesArr = Array.isArray(obj.images) ? obj.images : [];
  for (const item of imagesArr) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.url === 'string' && entry.url.length > 0) {
      return downloadImageUrlToDataUrl(entry.url);
    }
  }
  return null;
}

/** 1. 火山方舟（豆包 Seedream） */
async function callVolcengineArk(
  req: CartoonizeRequest,
  apiKey: string,
  baseUrl: string,
  model: string
): Promise<CartoonizeResponse> {
  const endpoint = baseUrl.endsWith('/images/generations')
    ? baseUrl
    : `${baseUrl}/images/generations`;
  const prompt = buildCartoonPrompt(req.style, true);
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };

  let res = await fetchJsonPost(endpoint, headers, {
    model,
    prompt,
    image: req.imageDataUrl,
    response_format: 'b64_json',
    watermark: false,
  });

  // Fallback for Seedream variants that do not accept response_format/watermark flags
  if (!res.ok && res.status === 400) {
    res = await fetchJsonPost(endpoint, headers, {
      model,
      prompt,
      image: req.imageDataUrl,
    });
  }

  if (!res.ok) {
    return { ok: false, error: extractErrorMessage(res.text, res.status) };
  }

  const json = JSON.parse(res.text) as unknown;
  const imageDataUrl = await extractOpenAiStyleImage(json);
  if (!imageDataUrl) {
    return { ok: false, error: '豆包接口已响应但未返回图片数据，请检查所选模型是否支持图生图' };
  }
  return { ok: true, imageDataUrl };
}

/** 2. 阿里云百炼（千问图像编辑 DashScope） */
async function callDashScope(
  req: CartoonizeRequest,
  apiKey: string,
  baseUrl: string,
  model: string
): Promise<CartoonizeResponse> {
  const endpoint = baseUrl.includes('/services/aigc/')
    ? baseUrl
    : `${baseUrl}/api/v1/services/aigc/multimodal-generation/generation`;
  const prompt = buildCartoonPrompt(req.style, true);

  const res = await fetchJsonPost(
    endpoint,
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    {
      model,
      input: {
        messages: [
          {
            role: 'user',
            content: [{ image: req.imageDataUrl }, { text: prompt }],
          },
        ],
      },
      parameters: {
        n: 1,
        watermark: false,
        prompt_extend: true,
      },
    }
  );

  if (!res.ok) {
    return { ok: false, error: extractErrorMessage(res.text, res.status) };
  }

  const json = JSON.parse(res.text) as {
    output?: {
      choices?: Array<{
        message?: {
          content?: Array<{ image?: string }>;
        };
      }>;
    };
  };

  const choices = json.output?.choices ?? [];
  for (const choice of choices) {
    const contents = choice.message?.content ?? [];
    for (const part of contents) {
      if (typeof part.image === 'string' && part.image.length > 0) {
        const imageDataUrl = await downloadImageUrlToDataUrl(part.image);
        return { ok: true, imageDataUrl };
      }
    }
  }

  return { ok: false, error: '阿里云百炼已响应但未返回图片结果，请检查模型是否为图像编辑模型' };
}

function extractImageFromInteractions(json: unknown): { mimeType: string; data: string } | null {
  if (!json || typeof json !== 'object') return null;
  const obj = json as Record<string, unknown>;

  const outputImg = obj.output_image as Record<string, unknown> | undefined;
  if (outputImg && typeof outputImg.data === 'string' && outputImg.data.length > 0) {
    return {
      mimeType:
        typeof outputImg.mime_type === 'string'
          ? outputImg.mime_type
          : typeof outputImg.mimeType === 'string'
          ? outputImg.mimeType
          : 'image/png',
      data: outputImg.data,
    };
  }

  const steps = Array.isArray(obj.steps) ? obj.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i] as Record<string, unknown> | undefined;
    const content = Array.isArray(step?.content) ? step.content : [];
    for (const item of content) {
      if (!item || typeof item !== 'object') continue;
      const part = item as Record<string, unknown>;
      if (part.type === 'image' && typeof part.data === 'string' && part.data.length > 0) {
        return {
          mimeType: typeof part.mime_type === 'string' ? part.mime_type : 'image/png',
          data: part.data,
        };
      }
    }
  }

  return null;
}

function extractImageFromGenerateContent(json: unknown): { mimeType: string; data: string } | null {
  if (!json || typeof json !== 'object') return null;
  const obj = json as Record<string, unknown>;
  const candidates = Array.isArray(obj.candidates) ? obj.candidates : [];
  for (const cand of candidates) {
    const c = cand as Record<string, unknown> | undefined;
    const content = c?.content as Record<string, unknown> | undefined;
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    for (const rawPart of parts) {
      if (!rawPart || typeof rawPart !== 'object') continue;
      const part = rawPart as Record<string, unknown>;
      const inline =
        (part.inlineData as Record<string, unknown> | undefined) ??
        (part.inline_data as Record<string, unknown> | undefined);
      if (inline && typeof inline.data === 'string' && inline.data.length > 0) {
        return {
          mimeType:
            typeof inline.mimeType === 'string'
              ? inline.mimeType
              : typeof inline.mime_type === 'string'
              ? inline.mime_type
              : 'image/png',
          data: inline.data,
        };
      }
    }
  }
  return null;
}

/** 3. Google Gemini（Nano Banana） */
async function callGemini(
  req: CartoonizeRequest,
  apiKey: string,
  baseUrl: string,
  model: string
): Promise<CartoonizeResponse> {
  const parsed = parseDataUrl(req.imageDataUrl);
  if (!parsed) {
    return { ok: false, error: '当前图片格式不支持发送到 AI 重绘' };
  }
  const prompt = buildCartoonPrompt(req.style, false);

  const primaryRes = await fetchJsonPost(
    `${baseUrl}/v1beta/interactions`,
    {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
      'Api-Revision': '2026-05-20',
    },
    {
      model,
      input: [
        { type: 'text', text: prompt },
        {
          type: 'image',
          mime_type: parsed.mimeType,
          data: parsed.base64,
        },
      ],
    }
  );

  if (primaryRes.ok) {
    const json = JSON.parse(primaryRes.text) as unknown;
    const img = extractImageFromInteractions(json) ?? extractImageFromGenerateContent(json);
    if (img) {
      return { ok: true, imageDataUrl: `data:${img.mimeType};base64,${img.data}` };
    }
    return {
      ok: false,
      error: 'Gemini 已响应但未返回图片数据，请检查所选模型是否支持生图',
    };
  }

  if ([400, 404, 405, 501].includes(primaryRes.status)) {
    const fallbackRes = await fetchJsonPost(
      `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      {
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: parsed.mimeType,
                  data: parsed.base64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ['IMAGE', 'TEXT'],
        },
      }
    );

    if (fallbackRes.ok) {
      const json = JSON.parse(fallbackRes.text) as unknown;
      const img = extractImageFromGenerateContent(json);
      if (img) {
        return { ok: true, imageDataUrl: `data:${img.mimeType};base64,${img.data}` };
      }
      return {
        ok: false,
        error: 'Gemini 未返回图像结果，可能当前模型不支持生图或触发了安全限制',
      };
    }

    return { ok: false, error: extractErrorMessage(fallbackRes.text, fallbackRes.status) };
  }

  return { ok: false, error: extractErrorMessage(primaryRes.text, primaryRes.status) };
}

/** 4. OpenAI 兼容接口（硅基流动 / 国内中转站 / gpt-image-1） */
async function callOpenAiCompat(
  req: CartoonizeRequest,
  apiKey: string,
  baseUrl: string,
  model: string
): Promise<CartoonizeResponse> {
  const parsed = parseDataUrl(req.imageDataUrl);
  if (!parsed) {
    return { ok: false, error: '当前图片格式不支持发送到 AI 重绘' };
  }
  const prompt = buildCartoonPrompt(req.style, false);

  // Try standard multipart /images/edits first
  const editsUrl = baseUrl.endsWith('/images/edits') ? baseUrl : `${baseUrl}/images/edits`;
  const form = new FormData();
  const ext = parsed.mimeType.includes('png') ? 'png' : 'jpg';
  const blob = new Blob([Buffer.from(parsed.base64, 'base64')], { type: parsed.mimeType });
  form.append('model', model);
  form.append('prompt', prompt);
  form.append('image', blob, `photo.${ext}`);
  form.append('n', '1');

  const editRes = await fetchWithTimeout(editsUrl, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  const editText = await editRes.text();

  if (editRes.ok) {
    const imageDataUrl = await extractOpenAiStyleImage(JSON.parse(editText) as unknown);
    if (imageDataUrl) return { ok: true, imageDataUrl };
  }

  // Fallback to JSON /images/generations with `image` field (used by many Chinese relays & SiliconFlow)
  if ([400, 404, 405, 415, 422, 501].includes(editRes.status)) {
    const genUrl = baseUrl.endsWith('/images/generations')
      ? baseUrl
      : `${baseUrl}/images/generations`;
    const genRes = await fetchJsonPost(
      genUrl,
      {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      {
        model,
        prompt,
        image: req.imageDataUrl,
        n: 1,
      }
    );

    if (genRes.ok) {
      const imageDataUrl = await extractOpenAiStyleImage(JSON.parse(genRes.text) as unknown);
      if (imageDataUrl) return { ok: true, imageDataUrl };
      return { ok: false, error: '兼容接口已响应但未返回图片数据' };
    }
    return { ok: false, error: extractErrorMessage(genRes.text, genRes.status) };
  }

  return { ok: false, error: extractErrorMessage(editText, editRes.status) };
}

/**
 * Multi-provider AI cartoon redraw dispatcher (Volcengine Seedream, DashScope Qwen, Gemini, OpenAI-compat).
 */
export async function cartoonizeWithAi(
  req: CartoonizeRequest,
  config: AiCartoonSettings
): Promise<CartoonizeResponse> {
  const apiKey = (config.apiKey || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      error: '请先在「API 设置」中填写所选平台的 API Key，或先使用免 Key 的「离线漫画贴纸」滤镜',
    };
  }

  const provider: AiCartoonProviderId = config.provider || 'volcengine';
  const defaults = PROVIDER_DEFAULTS[provider] ?? PROVIDER_DEFAULTS.volcengine;
  const baseUrl = (config.baseUrl || defaults.baseUrl).trim().replace(/\/+$/, '');
  const model = (config.model || defaults.model).trim() || defaults.model;

  try {
    if (provider === 'volcengine') {
      return await callVolcengineArk(req, apiKey, baseUrl, model);
    }
    if (provider === 'dashscope') {
      return await callDashScope(req, apiKey, baseUrl, model);
    }
    if (provider === 'gemini') {
      return await callGemini(req, apiKey, baseUrl, model);
    }
    return await callOpenAiCompat(req, apiKey, baseUrl, model);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: 'AI 生成超时（90秒），请检查网络或代理后重试' };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `网络请求失败：${msg}` };
  }
}
