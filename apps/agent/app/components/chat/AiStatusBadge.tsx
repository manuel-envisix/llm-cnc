import { useChatModels } from "@agent-native/core/client/use-chat-models";
import { useEffect, useState } from "react";

const CHATGPT_ENGINE = "chatgpt-subscription";
const SETTINGS_PATH = "/settings/model";

type Status = "chatgpt" | "ai" | "offline" | "none" | "loading";

/**
 * Shows which AI answers the next message: the ChatGPT plan, another provider, the Envisix
 * offline model (simple commands only) or none. Reads the same model selection as the composer,
 * so it follows a model change at once. Not connected → a link to the model settings (a new tab:
 * signing in with ChatGPT needs a top-level window, not the workspace frame).
 */
export function AiStatusBadge() {
  const models = useChatModels();
  const [offlineEngine, setOfflineEngine] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    fetch("/envisix-ai-info")
      .then((r) => (r.ok ? r.json() : { offlineEngine: null }))
      .then((info: { offlineEngine: string | null }) => {
        if (!cancelled) setOfflineEngine(info.offlineEngine);
      })
      .catch(() => {
        if (!cancelled) setOfflineEngine(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const engine = models.selectedEngine;
  const status: Status =
    models.isLoading || offlineEngine === undefined
      ? "loading"
      : models.configuredModels.length === 0 || !engine
        ? "none"
        : engine === CHATGPT_ENGINE
          ? "chatgpt"
          : engine === offlineEngine
            ? "offline"
            : "ai";
  if (status === "loading") return null;

  const model = models.selectedModel;
  const label = modelLabel(models.configuredModels, engine, model);
  const text =
    status === "chatgpt"
      ? `ChatGPT plan · ${label}`
      : status === "ai"
        ? `AI · ${label}`
        : status === "offline"
          ? "Offline model · simple commands only"
          : "No AI connected";
  const tone =
    status === "chatgpt" || status === "ai"
      ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
      : status === "offline"
        ? "border-amber-500/50 text-amber-600 dark:text-amber-400"
        : "border-red-500/50 text-red-600 dark:text-red-400";
  const dot =
    status === "chatgpt" || status === "ai"
      ? "bg-emerald-500"
      : status === "offline"
        ? "bg-amber-500"
        : "bg-red-500";

  return (
    <span
      className={`inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium whitespace-nowrap ${tone}`}
      data-envisix-ai-status={status}
      title={
        status === "offline"
          ? "The Envisix offline model answers: it only understands fixed commands (status, set up the machine, engrave \"TEXT\", run it, …). Connect ChatGPT or another provider for free-form requests."
          : status === "none"
            ? "No AI provider is connected."
            : `Answers come from ${text}.`
      }
    >
      <span className={`size-1.5 rounded-full ${dot}`} aria-hidden />
      {text}
      {(status === "offline" || status === "none") && (
        <a
          href={SETTINGS_PATH}
          target="_blank"
          rel="noopener"
          className="ml-1 underline underline-offset-2 hover:no-underline"
        >
          Connect AI
        </a>
      )}
    </span>
  );
}

function modelLabel(
  groups: { engine: string; modelDisplayNames?: Readonly<Record<string, string>> }[],
  engine: string,
  model: string,
): string {
  return groups.find((g) => g.engine === engine)?.modelDisplayNames?.[model] ?? model;
}
