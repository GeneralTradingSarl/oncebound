// What the model reads. It repeats these to the visitor, so each one says what is known and what to do next, and none
// says an action did not happen unless the site has said so.

import { toolError } from '@tensorpass/aiconnect';
import type { ToolDefinition } from '@tensorpass/aiconnect';

// What AI Connect gives a call that went silent. It keeps these words to itself, so they are copied here.
export const INTERRUPTED = toolError(
  'This action was interrupted. Its outcome is unknown; check before doing it again.',
);

// AI Connect tells the model to check before it does an action again. This is what the model checks with. It asks the
// visitor for nothing: it orders, pays and cancels nothing, and only stops a call that never arrived from arriving late.
export const CHECK_TOOL: ToolDefinition = {
  name: 'check_last_actions',
  title: 'Check the last actions',
  description: 'Says what became of the latest actions done for the visitor on this site, such as an order whose answer '
    + 'was lost. Call it when a result says that an outcome is unknown, before you do that action again, and when the '
    + 'visitor asks whether something went through.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
};

export const stillUnknown = (tool: string): string => `${INTERRUPTED} The site can't be reached right now. Call `
  + `${CHECK_TOOL.name} in a moment to find out. Calling ${tool} again is safe too: it finds out first, and never does `
  + 'an action twice.';

export const inDoubt = (tool: string): string => toolError(`This call was not sent. What became of an earlier ${tool} `
  + `call is still unknown, and the site can't be reached right now. Call ${CHECK_TOOL.name} in a moment to find out.`);

export const didNotRun = (reason: string): string => toolError(`This action did not run, and it can't run later: the `
  + `site never received it (${reason}). Call it again if the visitor still wants it.`);

export const earlierDone = (tool: string, answer: string): string => toolError(`This call was not sent. An earlier `
  + `${tool} call, whose answer had been lost, did go through, and the site answered: ${answer}\nTell the visitor, and `
  + 'call it again only if they want this one as well.');

export const DONE_UNREAD = 'This action went through. The site\'s answer to it can\'t be read again right now.';
