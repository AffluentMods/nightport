// Which of an AI's models a chat is on: one answer for every menu that shows it.
import type { ModelOption } from './types';

/** The model a chat is on: the one it names, or the one its session reports, or the provider's default. */
export function currentModel(models: ModelOption[], chosen: string | null, sessionModel: string | null) {
  const bySlug = (slug: string | null) =>
    slug
      ? (models.find(
          (m) => m.value === slug || m.resolvedModel === slug || m.efforts.some((e) => `${m.value}-${e}` === slug),
        ) ?? null)
      : null;
  if (chosen)
    return (
      bySlug(chosen) ??
      // A row the list no longer has (Claude's "Default (recommended)"): the chat is on the default.
      (chosen === 'default' ? (models.find((m) => m.isDefault) ?? null) : null)
    );
  return bySlug(sessionModel) ?? models.find((m) => m.isDefault) ?? null;
}
