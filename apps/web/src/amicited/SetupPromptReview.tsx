/* oxlint-disable shadcn/no-unknown-classes -- AmICited owns the prompt review. */
import { useState, type Dispatch, type SetStateAction } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { TrackingConfig } from "@amicited/cloud-client/tracking";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Checkbox } from "../components/ui/checkbox";
import { newMessageId } from "../lib/utils";

export function SetupPromptReview({
  prompts,
  setPrompts,
  busy,
  capacity,
}: {
  prompts: TrackingConfig["prompts"];
  setPrompts: Dispatch<SetStateAction<TrackingConfig["prompts"]>>;
  busy: boolean;
  capacity: number;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const selected = prompts.filter((p) => p.enabled && p.text.trim()).length;
  const hasBlank = prompts.some((p) => !p.text.trim());
  const allSelected = selected > 0 && selected >= Math.min(prompts.length, capacity);
  const addPrompt = () => {
    const id = newMessageId();
    setPrompts((rows) => [
      ...rows,
      { id, text: "", enabled: true, created: new Date().toISOString() },
    ]);
    setEditing(id);
  };
  return (
    <div data-am="am-prompt-review">
      {prompts.length > 0 && (
        <div data-am="am-prompt-selection">
          <Label>
            <Checkbox
              checked={allSelected}
              indeterminate={!allSelected && selected > 0}
              disabled={busy || hasBlank || (!capacity && !selected)}
              onCheckedChange={(checked) => {
                const additional = new Set(
                  prompts.filter((row) => !row.enabled).slice(0, Math.max(0, capacity - selected)),
                );
                setPrompts(
                  prompts.map((row) => ({
                    ...row,
                    enabled: checked && (row.enabled || additional.has(row)),
                  })),
                );
              }}
            />
            {allSelected ? "Clear all" : "Select all"}
          </Label>
          <span aria-live="polite">{selected} selected</span>
        </div>
      )}
      <div className="am-prompt-list">
        {prompts.map((p) => (
          <div key={p.id} className="am-prompt-row">
            <Checkbox
              aria-label={`Track ${p.text}`}
              checked={p.enabled}
              onCheckedChange={(enabled) =>
                setPrompts((rows) =>
                  rows.map((row) => (row.id === p.id ? { ...row, enabled } : row)),
                )
              }
            />
            {editing === p.id || !p.text.trim() ? (
              <Input
                aria-label="Prompt"
                maxLength={2000}
                autoFocus
                value={p.text}
                onChange={(e) =>
                  setPrompts((rows) =>
                    rows.map((row) => (row.id === p.id ? { ...row, text: e.target.value } : row)),
                  )
                }
                onBlur={() => setEditing(null)}
              />
            ) : (
              <span>{p.text}</span>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${p.text}`}
              title="Edit prompt"
              onClick={() => setEditing(p.id)}
            >
              <Pencil aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${p.text || "empty prompt"}`}
              title="Remove prompt"
              onClick={() => setPrompts((rows) => rows.filter((row) => row.id !== p.id))}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        ))}
      </div>
      <div data-am="am-prompt-add">
        <Button
          variant="ghost"
          disabled={busy || hasBlank || selected >= capacity}
          onClick={addPrompt}
        >
          <Plus aria-hidden="true" /> Add a prompt
        </Button>
      </div>
    </div>
  );
}
