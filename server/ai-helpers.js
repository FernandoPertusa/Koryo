// Helpers for the local AI features: the category list the model may answer with, and the
// pieces that let answers reach the browser while the (slow, CPU-bound) model is still writing.

const CATEGORIES = {
  'Engagement': ['Engagement', 'Belief', 'Loyalty', 'Accomplishment', 'Autonomy', 'Flexibility', 'Freedom of Opinion', 'Team', 'Growth', 'Learning', 'Management Support', 'Caring', 'Openness', 'Meaningful Work', 'Mission', 'Strategy', 'Peer Relationships', 'Recognition', 'Reward', 'Workload'],
  'Diversity & Inclusion': ['Diversity and Inclusion', 'Equality', 'Inclusiveness', 'Belonging', 'Feeling valued', 'Non-discrimination', 'Fair opportunities'],
  'Health & Wellbeing': ['Health and Wellbeing', 'Balance', 'Mental Wellbeing', 'Role-related stress', 'Taking sick days', 'Social Wellbeing'],
  'Transformation & Change': ['Transformation and Change', 'Belief in Change', 'Communicating Change', 'Rationale for Change', 'Individual Input'],
};

// Every subcategory name is unique, so it tells us its category
const SUB_TO_CATEGORY = Object.fromEntries(
  Object.entries(CATEGORIES).flatMap(([cat, subs]) => subs.map(sub => [sub, cat]))
);

// "- Engagement: Engagement, Belief, …" — one line per category, for prompts
const CATEGORY_LIST = Object.entries(CATEGORIES).map(([cat, subs]) => `- ${cat}: ${subs.join(', ')}`).join('\n');

// JSON schemas for Ollama's `format`: the model can only answer with known names
const categorizeSchema = {
  type: 'object',
  properties: {
    category: { type: 'string', enum: Object.keys(CATEGORIES) },
    subcategory: { type: 'string', enum: Object.keys(SUB_TO_CATEGORY) },
  },
  required: ['category', 'subcategory'],
};

function suggestSchema(count) {
  return {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        minItems: count,
        maxItems: count,
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            category: { type: 'string', enum: Object.keys(CATEGORIES) },
            sub: { type: 'string', enum: Object.keys(SUB_TO_CATEGORY) },
          },
          required: ['text', 'category', 'sub'],
        },
      },
    },
    required: ['questions'],
  };
}

// The subcategory decides the category when the model mixes them up; unknown names become ''.
function normalizeClassification(category, subcategory) {
  if (SUB_TO_CATEGORY[subcategory]) return { category: SUB_TO_CATEGORY[subcategory], subcategory };
  return { category: CATEGORIES[category] ? category : '', subcategory: '' };
}

// Feed it JSON text as it arrives; it returns every object that has just been completed while
// sitting directly inside an array (e.g. each item of {"questions": [{…}, {…}]}), parsed.
function createArrayItemExtractor() {
  let text = '';
  let pos = 0;
  let inString = false;
  let escaped = false;
  const stack = [];
  return function feed(chunk) {
    text += chunk;
    const found = [];
    for (; pos < text.length; pos++) {
      const ch = text[pos];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{' || ch === '[') stack.push({ ch, start: pos });
      else if (ch === '}' || ch === ']') {
        const open = stack.pop();
        const parent = stack[stack.length - 1];
        if (ch === '}' && open && parent && parent.ch === '[') {
          try { found.push(JSON.parse(text.slice(open.start, pos + 1))); } catch { /* not valid JSON: skip */ }
        }
      }
    }
    return found;
  };
}

// Reads an Ollama /api/generate stream (one {"response": "...", "done": bool} per line), calls
// onText with each piece and returns the whole text. Accepts any async iterable of bytes.
async function readOllamaStream(body, onText) {
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  const handleLine = line => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.error) throw new Error(`Local AI backend error: ${msg.error}`);
    if (msg.response) {
      full += msg.response;
      onText(msg.response);
    }
  };
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      handleLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  handleLine(buffer + decoder.decode());
  return full;
}

module.exports = {
  CATEGORIES,
  SUB_TO_CATEGORY,
  CATEGORY_LIST,
  categorizeSchema,
  suggestSchema,
  normalizeClassification,
  createArrayItemExtractor,
  readOllamaStream,
};
