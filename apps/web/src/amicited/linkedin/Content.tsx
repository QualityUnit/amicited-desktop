import { postText, type LinkedInAsset, type LinkedInPost } from "@amicited/cloud-client/linkedin";
import { Copy, Download, Eye, ImagePlus } from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { type Board, message } from "./usePublishing";

type Article = Extract<LinkedInPost, { kind: "article" }>;
type Block = NonNullable<Article["blocks"]>[number];
type Spans = Extract<Block, { children: unknown }>["children"];

function richText(children: Spans) {
  let offset = 0;
  return children.map((item) => {
    offset += item.text.length;
    const text = (
      <span
        className={`${item.bold ? "font-bold" : ""} ${item.italic ? "italic" : ""} ${item.underline ? "underline" : ""}`}
        style={{
          fontWeight: item.bold ? "bold" : undefined,
          fontStyle: item.italic ? "italic" : undefined,
          textDecoration: item.underline ? "underline" : undefined,
        }}
      >
        {item.text}
      </span>
    );
    return (
      <Fragment key={offset}>
        {item.href ? (
          <a
            href={item.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline"
          >
            {text}
          </a>
        ) : (
          text
        )}
      </Fragment>
    );
  });
}
function renderBlock(block: Block, index: number, assets: readonly LinkedInAsset[]) {
  switch (block.type) {
    case "heading":
      return block.level === 1 ? (
        <h2 key={index}>{richText(block.children)}</h2>
      ) : (
        <h3 key={index}>{richText(block.children)}</h3>
      );
    case "paragraph":
      return <p key={index}>{richText(block.children)}</p>;
    case "blockquote":
      return (
        <blockquote key={index} className="border-l-2 pl-3 italic">
          {richText(block.children)}
        </blockquote>
      );
    case "divider":
      return <hr key={index} />;
    case "list": {
      let offset = 0;
      const rows = block.items.map((row) => {
        offset += row.length;
        return <li key={offset}>{richText(row)}</li>;
      });
      return block.ordered ? (
        <ol className="list-decimal pl-5" key={index}>
          {rows}
        </ol>
      ) : (
        <ul className="list-disc pl-5" key={index}>
          {rows}
        </ul>
      );
    }
    case "image":
      return (
        <p key={index} className="text-muted-foreground">
          [Insert {imageLabel(assets, block.asset_id)}]
        </p>
      );
  }
}
function imageLabel(assets: readonly LinkedInAsset[], assetId: string) {
  const index = assets.findIndex((a) => a.asset_id === assetId);
  return index < 0 ? "missing image" : `image ${index + 1}`;
}
function ImageActions({ board, file }: { board: Board; file: LinkedInAsset }) {
  const [preview, show] = useState<string>();
  const [loading, setLoading] = useState(false);
  const id = imageLabel(board.snapshot.assets, file.asset_id);
  const view = async () => {
    setLoading(true);
    show(await board.asset(file).finally(() => setLoading(false)));
  };
  const save = async () => {
    const data = preview ?? (await board.asset(file));
    if (!data) return;
    const link = document.createElement("a");
    link.download = `linkedin-${id.replace(" ", "-")}.${file.mime === "image/png" ? "png" : "jpg"}`;
    link.href = data;
    link.click();
  };
  return (
    <>
      <Button variant="outline" size="sm" disabled={loading} onClick={() => void view()}>
        <Eye />
        {loading ? "Loading…" : `Preview ${id}`}
      </Button>
      <Button variant="ghost" size="sm" aria-label={`Save ${id}`} onClick={() => void save()}>
        <Download />
        Save
      </Button>
      {preview && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) show(undefined);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>Article {id}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <img
                src={preview}
                alt={`Local article ${id}`}
                className="mx-auto max-h-[60vh] max-w-full object-contain"
              />
            </DialogPanel>
            <DialogFooter>
              <Button size="sm" onClick={() => void save()}>
                <Download />
                Save image
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}

export function Images({ board }: { board: Board }) {
  const { requesting_thread: thread, assets } = board.snapshot;
  const [share, setShare] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const add = async (file: File) => {
    const mime = file.type;
    if (file.size > 8388608 || !file.size || (mime !== "image/png" && mime !== "image/jpeg")) {
      board.setError(message("INVALID_IMAGE"));
      return;
    }
    const image = await createImageBitmap(file).catch(() => undefined);
    if (!image || image.width * image.height > 40_000_000) {
      image?.close();
      board.setError(message("INVALID_IMAGE"));
      return;
    }
    image.close();
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const data = typeof reader.result === "string" ? reader.result.split(",")[1] : undefined;
      if (data)
        void board.run({
          action: "import",
          data,
          mime,
          ...(thread && share ? { thread_id: thread } : {}),
        });
    });
    reader.addEventListener("error", () => board.setError(message("INVALID_IMAGE")));
    reader.readAsDataURL(file);
  };
  return (
    <details className="rounded-xl border p-4">
      <summary className="cursor-pointer font-medium">
        Local image library · {assets.length}
      </summary>
      <div className="flex flex-col gap-3 pt-3">
        <p className="text-sm text-muted-foreground">
          PNG or JPEG up to 8 MB. These files stay on this computer.
        </p>
        {thread && (
          <label className="flex items-center gap-2">
            <Checkbox checked={share} onCheckedChange={setShare} />
            Let the requesting chat use new images in LinkedIn drafts
          </label>
        )}
        <input
          hidden
          ref={input}
          type="file"
          accept="image/png,image/jpeg"
          aria-label="Article image"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void add(file);
          }}
        />
        <div>
          <Button variant="outline" onClick={() => input.current?.click()} disabled={board.busy}>
            <ImagePlus />
            Add image
          </Button>
        </div>
        {assets.map((file) => (
          <div key={file.asset_id} className="flex flex-wrap items-center gap-2">
            <ImageActions board={board} file={file} />
            <span className="text-xs text-muted-foreground">
              {file.mime === "image/png" ? "PNG" : "JPEG"} · {Math.ceil(file.bytes / 1024)} KB
            </span>
            <Button
              size="sm"
              variant="ghost-destructive"
              disabled={board.busy}
              onClick={() => void board.run({ action: "remove_asset", asset_id: file.asset_id })}
            >
              Remove image
            </Button>
          </div>
        ))}
      </div>
    </details>
  );
}

export function Content({
  post,
  board,
  transfer,
}: {
  post: LinkedInPost;
  board: Board;
  transfer: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState("");
  const article = post.kind === "article" ? post : null;
  const images = article?.blocks?.filter((b) => b.type === "image") ?? [];
  const copy = async (label: string, text: string, html?: string) => {
    try {
      if (html && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([text], { type: "text/plain" }),
            "text/html": new Blob([html], { type: "text/html" }),
          }),
        ]);
      } else await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      board.setError("Clipboard access failed. Select the text in the preview to copy it.");
    }
  };
  const button = (label: string, text: string, rich = false) => (
    <Button
      size="sm"
      variant="outline"
      onClick={() => void copy(label, text, rich ? ref.current?.innerHTML : undefined)}
    >
      <Copy />
      {copied === label ? `Copied ${label}` : `Copy ${label}`}
    </Button>
  );
  const image = (id: string) => {
    const file = board.snapshot.assets.find((a) => a.asset_id === id);
    return file ? (
      <ImageActions board={board} file={file} key={id} />
    ) : (
      <span key={id}>Missing image</span>
    );
  };
  return (
    <>
      <div className="max-h-96 overflow-auto rounded-lg border bg-background p-4 wrap-anywhere">
        {article && <div className="mb-3 text-lg font-semibold">{article.title}</div>}
        <div ref={ref} className="space-y-2 whitespace-pre-wrap">
          {article?.blocks
            ? article.blocks.map((block, index) => renderBlock(block, index, board.snapshot.assets))
            : postText(post)}
        </div>
        {article?.share_text && (
          <div className="mt-4 border-t pt-3 whitespace-pre-wrap">
            <div className="mb-1 text-xs text-muted-foreground">Introductory post</div>
            {article.share_text}
          </div>
        )}
      </div>
      {transfer && (
        <div className="flex flex-wrap items-center gap-2">
          {article && button("title", article.title)}
          {button(article ? "body" : "post", postText(post), Boolean(article?.blocks))}
          {article?.share_text && button("intro", article.share_text)}
        </div>
      )}
      {article && (article.cover_asset_id || images.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {article.cover_asset_id && <>Cover {image(article.cover_asset_id)}</>}
          {images.length > 0 && <>Inline images {images.map((b) => image(b.asset_id))}</>}
          <p className="w-full text-xs text-muted-foreground">
            {images.length
              ? "Add the images in LinkedIn and remove the matching placeholders before saving."
              : "Add this cover image in LinkedIn before saving."}
          </p>
        </div>
      )}
    </>
  );
}
