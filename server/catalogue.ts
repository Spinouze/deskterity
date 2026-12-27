import type { Offer, Suggestion } from '../shared/protocol.ts';
import type { Hardware } from './hardware.ts';

type Entry = Pick<Offer, 'model' | 'name' | 'maker'> & { size: number };
const entry = (model: string, name: string, maker: string, size: number): Entry => ({
  model,
  name,
  maker,
  size,
});

/**
 * Open models of well-known makers that can use tools, with their size to download in GB. Names and sizes
 * were checked in the registry of Ollama on 2026-12-24. Any other model is added by its name.
 */
export const CATALOGUE: Entry[] = [
  entry('llama4:maverick', 'Llama 4 Maverick', 'Meta', 245),
  entry('mistral-5-flash:422b-a24b', 'Mistral 5 Flash', 'Mistral', 232),
  entry('nemotron-3.5-super:120b', 'Nemotron 3.5 Super', 'NVIDIA', 90),
  entry('devstral-2:123b', 'Devstral 2', 'Mistral', 75),
  entry('llama4:scout', 'Llama 4 Scout', 'Meta', 67),
  entry('command-a:111b', 'Command A', 'Cohere', 67),
  entry('gpt-oss:120b', 'GPT-OSS 120B', 'OpenAI', 65),
  entry('mistral-5-nano:95b-a7b', 'Mistral 5 Nano', 'Mistral', 53),
  entry('qwen3-coder-next:latest', 'Qwen3 Coder Next', 'Alibaba', 52),
  entry('deepseek-r1:70b', 'DeepSeek R1 70B', 'DeepSeek', 43),
  entry('qwen4:35b-a3b', 'Qwen4 35B', 'Alibaba', 37),
  entry('nemotron-3.5-lightning:30b', 'Nemotron 3.5 Lightning', 'NVIDIA', 25),
  entry('qwen3.6:35b', 'Qwen3.6 35B', 'Alibaba', 23),
  entry('gemma4:31b', 'Gemma 4 31B', 'Google', 20),
  entry('deepseek-r1:32b', 'DeepSeek R1 32B', 'DeepSeek', 20),
  entry('muse-glimmer-1.5:30b', 'Muse Glimmer 1.5', 'Meta', 19),
  entry('glm-4.7-flash:latest', 'GLM 4.7 Flash', 'Z.ai', 19),
  entry('gemma4:26b', 'Gemma 4 26B', 'Google', 19),
  entry('qwen3.8:27b', 'Qwen3.8 27B', 'Alibaba', 18),
  entry('devstral-small-2:24b', 'Devstral Small 2', 'Mistral', 15),
  entry('gpt-oss:20b', 'GPT-OSS 20B', 'OpenAI', 14),
  entry('ministral-3:14b', 'Ministral 3 14B', 'Mistral', 9.1),
  entry('deepseek-r1:14b', 'DeepSeek R1 14B', 'DeepSeek', 9),
  entry('gemma4:12b', 'Gemma 4 12B', 'Google', 8),
  entry('qwen3.5:9b', 'Qwen3.5 9B', 'Alibaba', 6.6),
  entry('gemma4:e4b', 'Gemma 4 E4B', 'Google', 6.6),
  entry('ministral-3:8b', 'Ministral 3 8B', 'Mistral', 6),
  entry('granite4.1:8b', 'Granite 4.1 8B', 'IBM', 5.3),
  entry('deepseek-r1:8b', 'DeepSeek R1 8B', 'DeepSeek', 5.2),
  entry('qwen3.5:4b', 'Qwen3.5 4B', 'Alibaba', 3.4),
  entry('nemotron-3-nano:4b', 'Nemotron 3 Nano 4B', 'NVIDIA', 2.8),
  entry('phi4-mini:3.8b', 'Phi-4 Mini', 'Microsoft', 2.5),
];

/** Too large for a computer: they run at Ollama, with an account of the person. */
export const ONLINE: Omit<Entry, 'size'>[] = [
  { model: 'deepseek-v4.1-flash:cloud', name: 'DeepSeek V4.1 Flash', maker: 'DeepSeek' },
  { model: 'deepseek-v4-pro:cloud', name: 'DeepSeek V4 Pro', maker: 'DeepSeek' },
  { model: 'kimi-k3.1-pro:cloud', name: 'Kimi K3.1 Pro', maker: 'Moonshot AI' },
  { model: 'glm-5.4:cloud', name: 'GLM 5.4', maker: 'Z.ai' },
  { model: 'minimax-m3.1-flash:cloud', name: 'MiniMax M3.1 Flash', maker: 'MiniMax' },
  { model: 'mistral-large-4:cloud', name: 'Mistral Large 4', maker: 'Mistral' },
  { model: 'muse-spark-open:cloud', name: 'Muse Spark Open', maker: 'Meta' },
  { model: 'mimo-v2.6-pro:cloud', name: 'MiMo V2.6 Pro', maker: 'Xiaomi' },
  { model: 'hy4:cloud', name: 'Hy4', maker: 'Tencent' },
  { model: 'nemotron-3.5-super:cloud', name: 'Nemotron 3.5 Super', maker: 'NVIDIA' },
  { model: 'gpt-oss:120b-cloud', name: 'GPT-OSS 120B', maker: 'OpenAI' },
];

export const nameOf = (model: string): string | undefined =>
  [...CATALOGUE, ...ONLINE].find((one) => one.model === model)?.name;

/** Room for what the agent reads, besides the model itself. */
const WORK_ROOM = 1.5;
/** What the other programs need. */
const MEMORY_KEPT = 6;

/** In the memory of the card, the answer is fast. Shared with the processor, it is slow. */
export function speedOf(size: number, { graphics, memory }: Hardware): 'fast' | 'slow' | null {
  if (size + WORK_ROOM <= graphics) return 'fast';
  return size + WORK_ROOM <= graphics + (memory - MEMORY_KEPT) / 2 ? 'slow' : null;
}

/** One safe choice for each size of computer, from the largest. */
const ADVICE = ['gpt-oss:120b', 'qwen4:35b-a3b', 'gpt-oss:20b', 'qwen3.5:9b', 'qwen3.5:4b'];

/** The model that this computer runs well. Null when none would be usable. */
export function suggestModel(hardware: Hardware): Suggestion | null {
  const advised = ADVICE.flatMap((id) => CATALOGUE.filter(({ model }) => model === id));
  const fast = advised.find(({ size }) => speedOf(size, hardware) === 'fast');
  const smallest = advised.at(-1);
  if (fast) return { model: fast.model, size: fast.size, isSlow: false };
  if (!smallest || speedOf(smallest.size, hardware) === null) return null;
  return { model: smallest.model, size: smallest.size, isSlow: true };
}

/** What this computer can run, the fastest first, then the largest. */
export const offersFor = (hardware: Hardware): Offer[] =>
  CATALOGUE.flatMap((one) => {
    const speed = speedOf(one.size, hardware);
    return speed === null ? [] : [{ ...one, isSlow: speed === 'slow' }];
  }).sort((a, b) => Number(a.isSlow) - Number(b.isSlow));
