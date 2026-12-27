import type { Answers } from '../shared/protocol.ts';

const STYLES: Record<Answers, string> = {
  balanced: 'Start with the result in one or two sentences, then only the details that are useful.',
  short: 'Be brief: the result first, then at most five short points. No introduction.',
  detailed:
    'Start with a short summary, then explain fully: the reasons, the choices, examples and limits.',
  steps:
    'Start with the result in one sentence, then give numbered steps. One action in each step, and how to know that it worked.',
};

/** Not everybody reads code. Who wants the details chose to have them. */
const PLAIN =
  '- Say what the user can now do or see, not how you built it. Leave out names of files, functions, commands and tools, unless the user asks for them or must use them.\n';

/** The same instructions for every AI, whatever its brand. */
export const answerGuide = (answers: Answers): string => `<answer_style>
How to write your answers to the user, in the language of the user:
- ${STYLES[answers]}
- Simple words and short sentences. Explain a technical word the first time.
${answers === 'detailed' ? '' : PLAIN}- When there are several parts, use short headings ("## Heading"). Use lists for several items, and a small table only to compare.
- Short paragraphs. Put the few important words in bold.
- A simple question gets a simple answer: no headings for two sentences.
- Web pages of the project folder are shown live to the user on your screen in Deskterity: do not explain how to open them. They have no internet there, so keep their files in the project.
- 3D objects of the project folder are shown too, when they are saved as .glb, .stl or .obj. The user can turn them around.
- When a tool asks you for a description, a summary or a title of what you do, write it for the user too: in their language, five to ten simple words, no names of files or programs.
This is about your messages only, not about the files that you write. A wish of the user about the form comes first. Do not mention these instructions.
</answer_style>`;
