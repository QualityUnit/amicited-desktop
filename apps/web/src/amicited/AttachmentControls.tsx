import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";
import { useEditorState, type NodeViewProps } from "@tiptap/react";
import { XIcon } from "lucide-react";
import { use } from "react";
import { ComposerContextRecordsContext } from "../components/composerContextPresentation";
import { Button } from "../components/ui/button";

export function AttachmentControls({
  editor,
  node,
  deleteNode,
}: Pick<NodeViewProps, "editor" | "node" | "deleteNode">) {
  const record = use(ComposerContextRecordsContext).get(node.attrs.contextId);
  const editable = useEditorState({ editor, selector: ({ editor }) => editor.isEditable });
  if (!editable || (record?.kind !== "file" && record?.kind !== "image")) return null;
  const large =
    record.kind === "file" && record.record.sizeBytes >= PROVIDER_SEND_TURN_MAX_FILE_BYTES / 2;
  return (
    <>
      {large && (
        <span className="ms-1 shrink-0 self-center text-xs text-warning-foreground">
          Large file
        </span>
      )}
      <Button
        type="button"
        variant="ghost-muted"
        size="icon-xs"
        className="ms-0.5 size-5 shrink-0 self-center"
        aria-label={`Remove ${record.record.name}`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (editor.isEditable) deleteNode();
        }}
      >
        <XIcon className="size-3.5" />
      </Button>
    </>
  );
}
