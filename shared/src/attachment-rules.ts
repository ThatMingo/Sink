import { harnessTraits } from './harnesses.js';
import type { Attachment, HarnessId } from './types.js';

/**
 * Why a harness or model can't take an attachment, or null when it can (CHAT.md: "An attachment the
 * harness or the model can't take is refused, with the reason"). Nothing is dropped or turned into
 * something else on the way.
 */
export function attachmentRefusal(params: {
  harnessId: HarnessId;
  harnessName: string;
  attachment: Attachment;
  /** What an added harness reported about images; undefined while it's unknown. */
  acceptsImages?: boolean;
  /**
   * The chat's model, when the user set its Sees images in Settings → Models (PROVIDERS.md "What a model can do"):
   * only an explicit No refuses a picture; a model nobody set is never refused (local-model recovery, plan PR 6).
   */
  model?: { name: string; seesImages?: boolean };
}): string | null {
  const { harnessId, harnessName, attachment: att } = params;
  const traits = harnessTraits(harnessId);
  if (att.kind === 'image') {
    if (params.acceptsImages === false) {
      return `${harnessName} can't take images, so "${att.name}" can't be sent.`;
    }
    if (params.model?.seesImages === false) {
      return `${params.model.name} is set to "Sees images: No" in Settings → Models, so "${att.name}" can't be sent.`;
    }
    if (traits.imageTypes && !traits.imageTypes.includes(att.mimeType)) {
      return `${harnessName} takes JPEG, PNG, GIF and WebP images, so "${att.name}" can't be sent.`;
    }
    return null;
  }
  if (att.kind === 'pasted_text') return null;
  if (traits.files === 'pdf-and-text') {
    if (att.mimeType === 'application/pdf' || att.textContent !== undefined) return null;
    return `${harnessName} takes images, PDFs and text files up to 512 KB, so "${att.name}" can't be sent.`;
  }
  if (traits.files === 'text') {
    if (att.textContent !== undefined) return null;
    return `${harnessName} takes images and text files up to 512 KB, so "${att.name}" can't be sent.`;
  }
  return null;
}
