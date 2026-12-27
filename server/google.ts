import { request as requestHttp } from 'node:http';
import { request as requestHttps } from 'node:https';
import { setTimeout } from 'node:timers/promises';
import { z } from 'zod';
import type { MediaTask } from '../shared/services.ts';

/** The official Gemini API, read on 2026-12-24: https://aistudio.google.com/docs/omni */
export const GOOGLE = 'https://generativelanguage.googleapis.com/v1beta';
const VIDEO_MODEL = 'gemini-omni-1.2-flash';
const IMAGE_MODEL = 'gemini-nano-banana-3';
const POLL_MS = 3000;

export type Shape = 'wide' | 'tall' | 'square';

export interface GoogleOrder {
  task: Extract<MediaTask, 'image' | 'video'>;
  prompt: string;
  shape: Shape;
  seconds: number;
  /** Of the finished picture. */
  type: 'image/png' | 'image/jpeg';
  /** Pictures to start from, in base64. */
  images: { data: string; type: string }[];
}

const problem = z.object({ error: z.object({ message: z.string() }) });
const made = z.object({
  steps: z
    .array(
      z.object({
        type: z.string(),
        content: z
          .array(
            z.object({
              type: z.string(),
              text: z.string().optional(),
              data: z.string().optional(),
              uri: z.string().optional(),
            }),
          )
          .nullish(),
      }),
    )
    .default([]),
});
const RATIOS: Record<Shape, string> = { wide: '16:9', tall: '9:16', square: '1:1' };

/** A video takes minutes, longer than "fetch" waits for the first word of an answer. */
function post(url: string, headers: Record<string, string>, body: string, signal: AbortSignal) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const request = url.startsWith('https:') ? requestHttps : requestHttp;
    const sent = request(url, { method: 'POST', headers, signal }, (response) => {
      const parts: Buffer[] = [];
      response.on('data', (part: Buffer) => parts.push(part));
      response.on('error', reject);
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }),
      );
    });
    sent.on('error', reject);
    sent.end(body);
  });
}

/** Google explains its refusals: a missing payment, a forbidden subject… */
function refusalOf(status: number, text: string): Error {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    // Not an answer of the service itself.
  }
  const { data: found } = problem.safeParse(Array.isArray(data) ? data[0] : data);
  const reason = found?.error.message.slice(0, 600) ?? 'No explanation.';
  const isUnpaid = status === 402 || status === 403 || status === 429;
  const advice = isUnpaid
    ? ' The user can see the credits and the limits of this key in Google AI Studio.'
    : '';
  return new Error(`Google refused (${status}): ${reason}${advice}`);
}

/** Whether Google knows this key. Nothing is made, so nothing is paid. */
export async function isGoogleKey(key: string, base = GOOGLE): Promise<boolean> {
  const { status } = await fetch(`${base}/models?pageSize=1`, {
    headers: { 'x-goog-api-key': key },
    signal: AbortSignal.timeout(20_000),
  });
  return status === 200;
}

async function download(uri: string, key: string, signal: AbortSignal, base: string) {
  // The key only goes to Google: the address itself is not trusted.
  const [, id] = /\bfiles\/([\w-]+)/.exec(uri) ?? [];
  if (id === undefined) throw new Error('Google gave no file.');
  const headers = { 'x-goog-api-key': key };
  for (;;) {
    const answer = await fetch(`${base}/files/${id}`, { headers, signal });
    const text = await answer.text();
    if (!answer.ok) throw refusalOf(answer.status, text);
    const { state } = z.object({ state: z.string().optional() }).parse(JSON.parse(text));
    if (state === 'FAILED') throw new Error('Google could not finish the video.');
    if (state !== 'PROCESSING') break;
    await setTimeout(POLL_MS, undefined, { signal });
  }
  let file = await fetch(`${base}/files/${id}:download?alt=media`, {
    headers,
    signal,
    redirect: 'manual',
  });
  const next = file.headers.get('location');
  if (next !== null) file = await fetch(new URL(next, base), { signal });
  if (!file.ok) throw refusalOf(file.status, await file.text());
  return Buffer.from(await file.arrayBuffer());
}

/** Makes one picture or one video with the key of the person, who pays for it. */
export async function makeWithGoogle(
  key: string,
  { task, prompt, shape, seconds, type, images }: GoogleOrder,
  signal: AbortSignal,
  base = GOOGLE,
): Promise<Buffer> {
  const isVideo = task === 'video';
  const body = {
    model: isVideo ? VIDEO_MODEL : IMAGE_MODEL,
    input: [
      ...images.map((image) => ({ type: 'image', data: image.data, mime_type: image.type })),
      { type: 'text', text: prompt },
    ],
    response_format: isVideo
      ? {
          type: 'video',
          // A square video does not exist here.
          aspect_ratio: RATIOS[shape === 'square' ? 'wide' : shape],
          duration: `${seconds}s`,
          delivery: 'uri',
        }
      : { type: 'image', aspect_ratio: RATIOS[shape], mime_type: type },
  };
  const headers = {
    'Content-Type': 'application/json',
    'x-goog-api-key': key,
    ...(isVideo ? {} : { 'Api-Revision': '2026-05-20' }),
  };
  const { status, text } = await post(
    `${base}/interactions`,
    headers,
    JSON.stringify(body),
    signal,
  );
  if (status !== 200) throw refusalOf(status, text);
  const said = made
    .parse(JSON.parse(text))
    .steps.filter((step) => step.type === 'model_output')
    .flatMap(({ content }) => content ?? []);
  const result = said.find((one) => one.type === task);
  if (result?.data !== undefined) return Buffer.from(result.data, 'base64');
  if (result?.uri !== undefined) return download(result.uri, key, signal, base);
  const words = said.flatMap((one) => one.text ?? []).join(' ');
  throw new Error(`Google made nothing. ${words}`.trim().slice(0, 600));
}

/** What Google asks, in US dollars, read on its price page on 2026-12-24. */
export const priceOf = ({ task, seconds }: Pick<GoogleOrder, 'task' | 'seconds'>): number =>
  task === 'video' ? seconds * 0.07 : 0.034;
