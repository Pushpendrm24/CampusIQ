import { useState, type ReactNode } from "react";
import {
  Archive,
  Combine,
  Download,
  FileImage,
  FileOutput,
  Scissors,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { apiBlob, downloadBlob } from "../lib/api";
import { useToast } from "../lib/contexts";
import { formatBytes } from "../lib/utils";
import {
  Button,
  Card,
  Disclaimer,
  Field,
  InlineNote,
  PageHeader,
  SelectInput,
  Tabs,
  TextInput,
} from "../components/ui";

type Tab = "merge" | "split" | "compress" | "pdf-images" | "images-pdf" | "image";

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "merge", label: "Merge PDFs", icon: <Combine size={14} /> },
  { id: "split", label: "Split PDF", icon: <Scissors size={14} /> },
  { id: "compress", label: "Compress PDF", icon: <Archive size={14} /> },
  { id: "pdf-images", label: "PDF → images", icon: <FileImage size={14} /> },
  { id: "images-pdf", label: "Images → PDF", icon: <FileOutput size={14} /> },
  { id: "image", label: "Image tools", icon: <SlidersHorizontal size={14} /> },
];

const MAX_PDF_MB = 30;
const MAX_IMAGE_MB = 20;

export function FileTools() {
  const [tab, setTab] = useState<Tab>(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    const normalized = requested === "pdf-merge" ? "merge"
      : requested === "pdf-split" ? "split"
        : requested === "pdf-compress" ? "compress"
          : requested === "image-compress" || requested === "image-resize" || requested === "image-convert"
            ? "image" : requested;
    return TABS.some((item) => item.id === normalized) ? normalized as Tab : "merge";
  });

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        eyebrow="PDF & file tools"
        title="Process files privately"
        description="Files are sent to the CampusIQ server for temporary processing and returned immediately. They are not added to academic records or retained after the request."
      />

      <InlineNote tone="info">
        Supported limits: PDF up to {MAX_PDF_MB} MB each, images up to {MAX_IMAGE_MB} MB each, 300 pages
        per PDF and 120 MB combined per request. Password-protected PDFs are rejected.
      </InlineNote>

      <Tabs items={TABS} active={tab} onChange={setTab} />

      {tab === "merge" ? <MergePanel /> : null}
      {tab === "split" ? <SplitPanel /> : null}
      {tab === "compress" ? <CompressPanel /> : null}
      {tab === "pdf-images" ? <PdfImagesPanel /> : null}
      {tab === "images-pdf" ? <ImagesPdfPanel /> : null}
      {tab === "image" ? <ImagePanel /> : null}

      <Disclaimer>
        Output quality and file-size changes depend on the source document. The app reports failures
        explicitly and never returns an empty or corrupted download silently.
      </Disclaimer>
    </div>
  );
}

function useJob() {
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const run = async (action: () => Promise<void>, successTitle: string) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      await action();
      notify({ type: "success", title: successTitle });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "The file operation failed.";
      setError(message);
      notify({ type: "error", title: "File operation failed", message });
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, result, setResult, run };
}

function FileDrop({
  accept,
  multiple,
  files,
  onChange,
  label,
}: {
  accept: string;
  multiple?: boolean;
  files: File[];
  onChange: (files: File[]) => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-midnight/25 px-4 py-8 text-center transition-colors hover:border-sky/40 hover:bg-elevated/30">
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-electric/10 text-sky">
        <Upload size={16} />
      </span>
      <span className="text-xs font-medium text-ink">{label}</span>
      <span className="text-[10.5px] text-muted">
        {files.length
          ? `${files.length} file${files.length === 1 ? "" : "s"} selected · ${formatBytes(
              files.reduce((sum, file) => sum + file.size, 0),
            )}`
          : "Click to choose a file"}
      </span>
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        onChange={(event) => onChange(Array.from(event.target.files ?? []))}
      />
    </label>
  );
}

function ResultLine({ result }: { result: string | null }) {
  if (!result) return null;
  return (
    <InlineNote tone="success" className="mt-3">
      <span className="inline-flex items-center gap-1">
        <Download size={12} /> {result}
      </span>
    </InlineNote>
  );
}

function MergePanel() {
  const job = useJob();
  const [files, setFiles] = useState<File[]>([]);

  const submit = () =>
    job.run(async () => {
      if (files.length < 2) throw new Error("Select at least two PDF files.");
      const form = new FormData();
      for (const file of files) form.append("files", file);
      const response = await apiBlob("/api/files/pdf/merge", { method: "POST", body: form });
      downloadBlob(response, "merged.pdf");
      job.setResult(`Merged ${files.length} PDFs · ${formatBytes(response.size)}`);
    }, "PDFs merged");

  return (
    <Card className="p-4">
      <h2 className="text-[15px] font-semibold text-ink">Merge PDFs</h2>
      <p className="mt-0.5 text-[11px] text-muted">
        Files are combined in the order selected. Page ranges are preserved exactly.
      </p>
      <div className="mt-3">
        <FileDrop
          accept="application/pdf,.pdf"
          multiple
          files={files}
          onChange={setFiles}
          label="Choose two or more PDF files"
        />
      </div>
      {files.length ? (
        <div className="mt-3 space-y-1">
          {files.map((file, index) => (
            <div
              key={`${file.name}-${index}`}
              className="flex items-center gap-2 rounded-lg border border-line/50 bg-midnight/25 px-2.5 py-1.5 text-[11px]"
            >
              <span className="num w-5 text-muted">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate text-ink/85">{file.name}</span>
              <span className="text-muted">{formatBytes(file.size)}</span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="mt-3 flex justify-end">
        <Button variant="primary" loading={job.busy} disabled={files.length < 2} onClick={submit}>
          Merge and download
        </Button>
      </div>
      {job.error ? <JobError message={job.error} /> : null}
      <ResultLine result={job.result} />
    </Card>
  );
}

function SplitPanel() {
  const job = useJob();
  const [file, setFile] = useState<File[]>([]);
  const [ranges, setRanges] = useState("");

  const submit = () =>
    job.run(async () => {
      if (!file[0]) throw new Error("Choose a PDF file.");
      const form = new FormData();
      form.append("file", file[0]);
      form.append("ranges", ranges.trim());
      const response = await apiBlob("/api/files/pdf/split", { method: "POST", body: form });
      downloadBlob(response, "split.pdf");
      job.setResult(`Split result ready · ${formatBytes(response.size)}`);
    }, "PDF split");

  return (
    <Card className="p-4">
      <h2 className="text-[15px] font-semibold text-ink">Split PDF</h2>
      <p className="mt-0.5 text-[11px] text-muted">
        Enter ranges like <span className="font-mono text-sky">1-3,5,7-9</span>. Leave blank to extract
        every page individually. Multiple groups are returned as a ZIP.
      </p>
      <div className="mt-3">
        <FileDrop
          accept="application/pdf,.pdf"
          files={file}
          onChange={setFile}
          label="Choose a PDF file"
        />
      </div>
      <div className="mt-3">
        <Field label="Page ranges" hint="1-based. Use commas to separate groups; a single page is fine.">
          <TextInput
            value={ranges}
            onChange={(event) => setRanges(event.target.value)}
            placeholder="1-3,5,7-9 (blank = every page)"
            className="font-mono"
          />
        </Field>
      </div>
      <div className="mt-3 flex justify-end">
        <Button variant="primary" loading={job.busy} disabled={!file.length} onClick={submit}>
          Split and download
        </Button>
      </div>
      {job.error ? <JobError message={job.error} /> : null}
      <ResultLine result={job.result} />
    </Card>
  );
}

function CompressPanel() {
  const job = useJob();
  const [file, setFile] = useState<File[]>([]);
  const [quality, setQuality] = useState("balanced");

  const submit = () =>
    job.run(async () => {
      if (!file[0]) throw new Error("Choose a PDF file.");
      const form = new FormData();
      form.append("file", file[0]);
      form.append("quality", quality);
      const response = await apiBlob("/api/files/pdf/compress", { method: "POST", body: form });
      downloadBlob(response, "compressed.pdf");
      job.setResult(`Compressed output · ${formatBytes(response.size)}`);
    }, "PDF compressed");

  return (
    <Card className="p-4">
      <h2 className="text-[15px] font-semibold text-ink">Compress PDF</h2>
      <p className="mt-0.5 text-[11px] text-muted">
        The server rewrites the file with garbage collection and deflate compression. If the result would
        be larger, the original bytes are returned instead.
      </p>
      <div className="mt-3">
        <FileDrop
          accept="application/pdf,.pdf"
          files={file}
          onChange={setFile}
          label="Choose a PDF file"
        />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Level">
          <SelectInput value={quality} onChange={(event) => setQuality(event.target.value)}>
            <option value="light">Light</option>
            <option value="balanced">Balanced</option>
            <option value="strong">Strong</option>
          </SelectInput>
        </Field>
      </div>
      <div className="mt-3 flex justify-end">
        <Button variant="primary" loading={job.busy} disabled={!file.length} onClick={submit}>
          Compress and download
        </Button>
      </div>
      {job.error ? <JobError message={job.error} /> : null}
      <ResultLine result={job.result} />
    </Card>
  );
}

function PdfImagesPanel() {
  const job = useJob();
  const [file, setFile] = useState<File[]>([]);
  const [format, setFormat] = useState("png");
  const [dpi, setDpi] = useState("150");

  const submit = () =>
    job.run(async () => {
      if (!file[0]) throw new Error("Choose a PDF file.");
      const form = new FormData();
      form.append("file", file[0]);
      form.append("format", format);
      form.append("dpi", dpi);
      const response = await apiBlob("/api/files/pdf/images", { method: "POST", body: form });
      downloadBlob(response, "pdf-images.zip");
      job.setResult(`Page images ready · ${formatBytes(response.size)}`);
    }, "Pages exported as images");

  return (
    <Card className="p-4">
      <h2 className="text-[15px] font-semibold text-ink">PDF → images</h2>
      <p className="mt-0.5 text-[11px] text-muted">
        Every page is rendered to an image and returned as a ZIP. Requests are limited to 100 pages.
      </p>
      <div className="mt-3">
        <FileDrop
          accept="application/pdf,.pdf"
          files={file}
          onChange={setFile}
          label="Choose a PDF file"
        />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Image format">
          <SelectInput value={format} onChange={(event) => setFormat(event.target.value)}>
            <option value="png">PNG</option>
            <option value="jpg">JPG</option>
          </SelectInput>
        </Field>
        <Field label="Resolution (DPI)" hint="72–300. Higher values produce larger images.">
          <TextInput type="number" min={72} max={300} step="1" value={dpi} onChange={(event) => setDpi(event.target.value)} />
        </Field>
      </div>
      <div className="mt-3 flex justify-end">
        <Button variant="primary" loading={job.busy} disabled={!file.length} onClick={submit}>
          Export images
        </Button>
      </div>
      {job.error ? <JobError message={job.error} /> : null}
      <ResultLine result={job.result} />
    </Card>
  );
}

function ImagesPdfPanel() {
  const job = useJob();
  const [files, setFiles] = useState<File[]>([]);

  const submit = () =>
    job.run(async () => {
      if (!files.length) throw new Error("Select at least one image.");
      const form = new FormData();
      for (const file of files) form.append("files", file);
      const response = await apiBlob("/api/files/images/pdf", { method: "POST", body: form });
      downloadBlob(response, "images.pdf");
      job.setResult(`PDF built from ${files.length} image${files.length === 1 ? "" : "s"} · ${formatBytes(response.size)}`);
    }, "Images converted to PDF");

  return (
    <Card className="p-4">
      <h2 className="text-[15px] font-semibold text-ink">Images → PDF</h2>
      <p className="mt-0.5 text-[11px] text-muted">
        Images are placed in selection order and auto-rotated using their EXIF orientation. Up to 60 images
        are supported.
      </p>
      <div className="mt-3">
        <FileDrop
          accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/tiff"
          multiple
          files={files}
          onChange={setFiles}
          label="Choose one or more images"
        />
      </div>
      <div className="mt-3 flex justify-end">
        <Button variant="primary" loading={job.busy} disabled={!files.length} onClick={submit}>
          Build PDF
        </Button>
      </div>
      {job.error ? <JobError message={job.error} /> : null}
      <ResultLine result={job.result} />
    </Card>
  );
}

function ImagePanel() {
  const job = useJob();
  const [file, setFile] = useState<File[]>([]);
  const [action, setAction] = useState("compress");
  const [format, setFormat] = useState("");
  const [quality, setQuality] = useState("82");
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");

  const submit = () =>
    job.run(async () => {
      if (!file[0]) throw new Error("Choose an image file.");
      const form = new FormData();
      form.append("file", file[0]);
      form.append("action", action);
      if (format) form.append("format", format);
      form.append("quality", quality);
      if (width) form.append("width", width);
      if (height) form.append("height", height);
      const response = await apiBlob("/api/files/image/process", { method: "POST", body: form });
      downloadBlob(response, "image");
      job.setResult(`Processed image · ${formatBytes(response.size)}`);
    }, "Image processed");

  return (
    <Card className="p-4">
      <h2 className="text-[15px] font-semibold text-ink">Image tools</h2>
      <p className="mt-0.5 text-[11px] text-muted">
        Compress, resize or convert a single image. Resize keeps the aspect ratio when both width and
        height are provided (the image is fitted inside the box).
      </p>
      <div className="mt-3">
        <FileDrop
          accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/tiff"
          files={file}
          onChange={setFile}
          label="Choose an image"
        />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Action">
          <SelectInput value={action} onChange={(event) => setAction(event.target.value)}>
            <option value="compress">Compress</option>
            <option value="resize">Resize</option>
            <option value="convert">Convert format</option>
          </SelectInput>
        </Field>
        <Field label="Output format" hint="Leave blank to keep the source format where possible.">
          <SelectInput value={format} onChange={(event) => setFormat(event.target.value)}>
            <option value="">Auto</option>
            <option value="JPEG">JPEG</option>
            <option value="PNG">PNG</option>
            <option value="WEBP">WEBP</option>
          </SelectInput>
        </Field>
        <Field label="Quality" hint="1–100. Applies to JPEG and WEBP.">
          <TextInput
            type="number"
            min={1}
            max={100}
            value={quality}
            onChange={(event) => setQuality(event.target.value)}
          />
        </Field>
        {action === "resize" ? (
          <>
            <Field label="Width (px)">
              <TextInput
                type="number"
                min={1}
                max={10000}
                value={width}
                onChange={(event) => setWidth(event.target.value)}
                placeholder="Optional"
              />
            </Field>
            <Field label="Height (px)">
              <TextInput
                type="number"
                min={1}
                max={10000}
                value={height}
                onChange={(event) => setHeight(event.target.value)}
                placeholder="Optional"
              />
            </Field>
          </>
        ) : null}
      </div>
      <div className="mt-3 flex justify-end">
        <Button variant="primary" loading={job.busy} disabled={!file.length} onClick={submit}>
          Process and download
        </Button>
      </div>
      {job.error ? <JobError message={job.error} /> : null}
      <ResultLine result={job.result} />
    </Card>
  );
}

function JobError({ message }: { message: string }) {
  return (
    <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-5 text-red-300">
      {message}
    </p>
  );
}
