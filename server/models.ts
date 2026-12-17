/** The parts of a Paseo provider listing that matter here. */
export interface ProviderEntry {
  provider: string;
  status: string;
  enabled?: boolean;
  label?: string;
  models?: ReadonlyArray<{
    id: string;
    label: string;
    isDefault?: boolean;
    isSelectable?: boolean;
    legacy?: boolean;
    thinkingOptions?: ReadonlyArray<{ id: string }>;
  }>;
  modes?: ReadonlyArray<{ id: string; colorTier?: string; isUnattended?: boolean }>;
}

export interface ModelChoice {
  provider: string;
  /** Null uses the provider's default. */
  model?: string | null;
  thinkingOptionId?: string | null;
}

export interface Candidate {
  provider: string;
  model: string | null;
  thinkingOptionId?: string;
  modeId?: string;
  /** For people, such as "Haiku 5.5 (Claude)". */
  label: string;
}

/** The small models Paseo tries for its own commit messages, in its order. */
const SMALL_MODELS = ["haiku", "gpt-5.4-mini", "minimax-m3", "nemotron-3-super"];
/** A commit message needs little thought, and less is faster. */
const LEAST_THINKING = ["off", "none", "minimal", "low"];

type Model = NonNullable<ProviderEntry["models"]>[number];

const selectable = (entry: ProviderEntry) =>
  (entry.models ?? []).filter((model) => model.isSelectable !== false);

/** A provider can resell several vendors, as in `github-copilot/gpt-5`. */
const vendorOf = (model: string | null | undefined) =>
  model?.includes("/") ? model.slice(0, model.indexOf("/")) : null;

/**
 * The most careful mode on offer. Several providers start in a mode that runs tools without
 * asking, and this only needs text.
 */
function carefulMode({ modes = [] }: ProviderEntry): string | undefined {
  const mode =
    modes.find((item) => item.colorTier === "safe") ??
    modes.find((item) => item.colorTier === "planning") ??
    modes.find((item) => !item.isUnattended && item.colorTier !== "dangerous");
  return mode?.id;
}

function toCandidate(entry: ProviderEntry, choice: ModelChoice): Candidate {
  const models = selectable(entry);
  const model = choice.model
    ? models.find((item) => item.id === choice.model)
    : models.find((item) => item.isDefault);
  const options = model?.thinkingOptions?.map((option) => option.id) ?? [];
  const thinking =
    options.find((id) => id === choice.thinkingOptionId) ??
    LEAST_THINKING.find((id) => options.includes(id));
  const modeId = carefulMode(entry);
  const id = model?.id ?? choice.model ?? null;
  const provider = entry.label ?? entry.provider;
  return {
    provider: entry.provider,
    model: id,
    ...(thinking ? { thinkingOptionId: thinking } : {}),
    ...(modeId ? { modeId } : {}),
    label: id ? `${model?.label ?? id} (${provider})` : provider,
  };
}

function findSmallModel(entry: ProviderEntry, vendor: string | null): Model | undefined {
  const models = selectable(entry);
  for (const name of SMALL_MODELS) {
    const matches = models.filter((model) =>
      `${model.id} ${model.label}`.toLowerCase().includes(name),
    );
    // The vendor already in use is the one known to be signed in and paid for.
    const ranked = [
      matches.find((model) => !model.legacy && vendorOf(model.id) === vendor),
      matches.find((model) => !model.legacy),
      matches[0],
    ].find(Boolean);
    if (ranked) return ranked;
  }
  return undefined;
}

export interface ModelSources {
  entries: readonly ProviderEntry[];
  /** Picked in this plugin's settings. Nothing else is tried. */
  chosen: ModelChoice | null;
  /** Picked in Paseo's metadata generation settings. Nothing else is tried. */
  configured: readonly ModelChoice[];
  /** What the latest agent in this workspace runs on. */
  current: ModelChoice | null;
}

/** Models to try, best first. */
export function pickCandidates({ entries, chosen, configured, current }: ModelSources): Candidate[] {
  const ready = entries.filter((entry) => entry.enabled !== false && entry.status === "ready");
  const resolve = (choice: ModelChoice) => {
    const entry = ready.find((item) => item.provider === choice.provider);
    return entry ? [toCandidate(entry, choice)] : [];
  };
  if (chosen) return resolve(chosen);
  if (configured.length > 0) return configured.flatMap(resolve);

  // The provider this workspace already uses comes first, whichever it is.
  const inUse = (entry: ProviderEntry) => entry.provider === current?.provider;
  const ordered = [...ready.filter(inUse), ...ready.filter((entry) => !inUse(entry))];
  const small = ordered.flatMap((entry) => {
    const model = findSmallModel(entry, inUse(entry) ? vendorOf(current?.model) : null);
    return model ? [toCandidate(entry, { provider: entry.provider, model: model.id })] : [];
  });
  const defaults = ordered
    .filter((entry) => selectable(entry).some((model) => model.isDefault))
    .map((entry) => toCandidate(entry, { provider: entry.provider }));
  const seen = new Set<string>();
  return [
    ...small.filter(({ provider }) => provider === current?.provider),
    ...(current ? resolve(current) : []),
    ...small,
    // With no small model and no agent to copy, any provider with a default will do.
    ...(small.length === 0 ? defaults : []),
  ].filter(({ provider, model }) => {
    const key = `${provider}\0${model}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
