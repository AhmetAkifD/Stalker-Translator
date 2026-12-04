import { GoogleGenerativeAI } from "@google/generative-ai";
import { readThinking } from "../hooks/useAiSettings";

// Glossary terms that are sent with a request: terms with a translation that appear in the texts
// (case-insensitive). With `targetTexts` = null every term with a translation is returned.
// Editors use this too, so the list they show is exactly what the API receives.
export function matchGlossaryTerms(glossary = [], targetTexts = null) {
  if (!Array.isArray(glossary) || glossary.length === 0) return [];
  const validTerms = glossary.filter(
    item => item && typeof item.original === 'string' && typeof item.translation === 'string' &&
            item.original.trim() !== '' && item.translation.trim() !== ''
  );
  if (!targetTexts || validTerms.length === 0) return validTerms;
  const combinedText = (Array.isArray(targetTexts) ? targetTexts.join("\n") : targetTexts).toLowerCase();
  return validTerms.filter(item => combinedText.includes(item.original.trim().toLowerCase()));
}

export function buildGlossaryPrompt(glossary = [], targetTexts = null) {
  // DYNAMIC FILTERING: Only include terms that actually appear in the target text
  const validTerms = matchGlossaryTerms(glossary, targetTexts);
  if (validTerms.length === 0) return "";

  let promptAddition = "\n\nCRITICAL GLOSSARY & TURKISH SUFFIX / PRONUNCIATION RULES:\n";
  promptAddition += "1. You MUST strictly translate the following terms as specified whenever they appear.\n";
  promptAddition += "2. When attaching Turkish grammatical suffixes (e.g. dative -e/-a, genitive -in/-ın, locative -de/-da, ablative -den/-dan, accusative -i/-ı, etc.) to proper nouns or foreign terms, use an apostrophe (kesme işareti) and follow Turkish vowel harmony matching the Turkish pronunciation/reading specified below.\n";
  promptAddition += "Terms list:\n";

  validTerms.forEach(item => {
    const orig = item.original.trim();
    const trans = item.translation.trim();
    const pron = (item.pronunciation && typeof item.pronunciation === 'string') ? item.pronunciation.trim() : "";
    if (pron) {
      promptAddition += `- "${orig}" => "${trans}" (Türkçe Okunuşu / Ek Çekimi Kuralı: ${pron})\n`;
    } else {
      promptAddition += `- "${orig}" => "${trans}"\n`;
    }
  });
  return promptAddition;
}

export async function checkTokenLimit(textsArray, apiKey, prompt, modelName = "gemini-3.7-flash", glossary = []) {
  if (!apiKey) return 0;
  
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: modelName });
  
  const payload = JSON.stringify(textsArray);
  const glossaryPrompt = buildGlossaryPrompt(glossary, textsArray);
  const fullPrompt = prompt + glossaryPrompt + "\n\nTranslate the following JSON array of strings, returning only a JSON array of translated strings in the same order:\n" + payload;

  try {
    const { totalTokens } = await model.countTokens(fullPrompt);
    return totalTokens;
  } catch (e) {
    console.error("Token count error", e);
    return Math.ceil(fullPrompt.length / 4);
  }
}

// The exact prompt translateKeyed sends (also used to count its tokens beforehand).
// `context` (optional): read-only text placed before the rows, e.g. the whole scene the rows belong to.
function buildKeyedPrompt(entries, prompt, glossary = [], context = '') {
  const payload = {};
  for (const e of entries) payload[e.id] = e.text;
  const glossaryPrompt = buildGlossaryPrompt(glossary, entries.map((e) => e.text));
  return prompt + glossaryPrompt + (context ? "\n\n" + context : "") +
    "\n\nYou are given a JSON object. Each key is a row ID and each value is the text to translate. " +
    "Return a JSON object with exactly the same keys, each mapped to the translation of its own value. " +
    "Translate every key; never merge, split, skip or rename keys. Return raw JSON only, no markdown.\n\nObject to translate:\n" +
    JSON.stringify(payload);
}

// What translateKeyed would send, without sending it: { model, endpoint, body } where body is the
// generateContent JSON (the SDK sends exactly this shape). Used to save a request for inspection.
export function buildKeyedRequest(entries, prompt, modelName = "gemini-3.7-flash", glossary = [], context = '', thinking) {
  const generationConfig = { responseMimeType: "application/json" };
  if (thinking) generationConfig.thinkingConfig = { thinkingLevel: thinking.toUpperCase() };
  return {
    model: modelName,
    endpoint: `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`,
    body: { contents: [{ role: "user", parts: [{ text: buildKeyedPrompt(entries, prompt, glossary, context) }] }], generationConfig },
  };
}

// Input tokens one translateKeyed request would use (countTokens does not use generation quota).
// Falls back to a rough 4-characters-per-token estimate if counting fails; `estimated` says which.
export async function countKeyedTokens(entries, apiKey, prompt, modelName = "gemini-3.7-flash", glossary = [], context = '') {
  const fullPrompt = buildKeyedPrompt(entries, prompt, glossary, context);
  try {
    const model = new GoogleGenerativeAI(apiKey).getGenerativeModel({ model: modelName });
    const { totalTokens } = await model.countTokens(fullPrompt);
    return { tokens: totalTokens, estimated: false };
  } catch (e) {
    console.error("Token count error", e);
    return { tokens: Math.ceil(fullPrompt.length / 4), estimated: true };
  }
}

// Thinking level of a request: 'minimal' | 'low' | 'medium' | 'high' (generationConfig.thinkingConfig.
// thinkingLevel); '' = none sent (the model's own default); undefined = the site's setting (readThinking).
// Models without thinking levels (Gemini 2.5 and older) reject the setting; the request is then
// sent again without it (result.thinkingDropped = true).
async function generate(apiKey, modelName, generationConfig, fullPrompt, signal, thinking) {
  const level = thinking === undefined ? readThinking() : thinking;
  const send = (config) => new GoogleGenerativeAI(apiKey)
    .getGenerativeModel({ model: modelName, ...(config ? { generationConfig: config } : {}) })
    .generateContent(fullPrompt, signal ? { signal } : undefined);
  if (!level) return send(generationConfig);
  try {
    return await send({ ...(generationConfig || {}), thinkingConfig: { thinkingLevel: level.toUpperCase() } });
  } catch (error) {
    if (signal?.aborted || !/thinking/i.test(error?.message || '')) throw error;
    console.warn(`${modelName}: thinking level not accepted, sending without it`, error);
    const result = await send(generationConfig);
    result.thinkingDropped = true;
    return result;
  }
}

// Checks how a model treats the thinking levels: one tiny request per level, reports the thinking
// tokens the API counted and the time. -> [{ level, thoughts, total, ms, dropped, error }]
export async function probeThinking(apiKey, modelName, levels = ['', 'low', 'high']) {
  const out = [];
  for (const level of levels) {
    const t = performance.now();
    try {
      const r = await generate(apiKey, modelName, null, 'Translate to Turkish and answer with the translation only: "The mission starts at dawn. Keep your eyes open."', undefined, level);
      const u = r.response.usageMetadata || {};
      out.push({ level, thoughts: u.thoughtsTokenCount || 0, total: u.totalTokenCount || 0, ms: Math.round(performance.now() - t), dropped: !!r.thinkingDropped });
    } catch (error) {
      out.push({ level, error: error.message, ms: Math.round(performance.now() - t) });
    }
  }
  return out;
}

// Translates rows by ID instead of by position. `entries` is [{ id, text }]; the model gets
// {"<id>": "<text>", ...} and must answer with the same keys. Returns a Map(id -> translation)
// containing only the IDs that actually came back, so a skipped row stays missing instead of
// shifting every following translation by one. The Map's `usage` property holds the token usage
// reported by the API ({ promptTokenCount, candidatesTokenCount, thoughtsTokenCount, totalTokenCount })
// when available. `thinking`: see generate().
export async function translateKeyed(entries, apiKey, prompt, modelName = "gemini-3.7-flash", glossary = [], signal, context = '', thinking) {
  if (!apiKey) throw new Error("API Key is missing");

  const fullPrompt = buildKeyedPrompt(entries, prompt, glossary, context);

  let parsed;
  let usage = null;
  try {
    const result = await generate(apiKey, modelName, { responseMimeType: "application/json" }, fullPrompt, signal, thinking);
    usage = result.response.usageMetadata || null;
    let responseText = (await result.response.text()).trim();
    if (responseText.startsWith("```")) {
      responseText = responseText.replace(/^```[a-zA-Z]*\n?/, "").replace(/\n?```$/, "");
    }
    parsed = JSON.parse(responseText.trim());
  } catch (error) {
    console.error("Translation error:", error);
    throw new Error(`Translation failed using ${modelName}: ` + error.message);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Translation failed using ${modelName}: response is not a JSON object`);
  }

  const out = new Map();
  for (const e of entries) {
    const v = parsed[e.id];
    if (typeof v === "string" && v.trim() !== "") out.set(e.id, v);
  }
  out.usage = usage;
  return out;
}

export async function translateText(text, apiKey, prompt, modelName = "gemini-3.7-flash", glossary = [], thinking) {
  if (!apiKey) throw new Error("API Key is missing");

  const glossaryPrompt = buildGlossaryPrompt(glossary, text);
  const fullPrompt = prompt + glossaryPrompt + "\n\nText to translate:\n" + text;

  try {
    const result = await generate(apiKey, modelName, null, fullPrompt, undefined, thinking);
    return (await result.response.text()).trim();
  } catch (error) {
    console.error("Translation error:", error);
    throw new Error(`Translation failed using ${modelName}: ` + error.message);
  }
}
