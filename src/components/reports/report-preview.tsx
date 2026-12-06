import { useMemo, useState } from "react";
import { FileSpreadsheet, FileText, ImageOff } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { buildReportSheets } from "@/lib/report-excel";
import { cakraLogoUrl, evidenceSrc, MAX_PDF_EVIDENCE, type ReportDocument } from "@/lib/report-pdf";

export type ExportFormat = "pdf" | "excel";

interface ReportPreviewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  doc: ReportDocument | null;
  loading?: boolean;
  busy: ExportFormat | null;
  progress?: string | null;
  status?: { tone: "success" | "error"; message: string } | null;
  onDownload: (format: ExportFormat) => void;
}

/** Batas baris per tabel di pratinjau agar layar tetap ringan. */
const PREVIEW_ROW_LIMIT = 80;

function EvidenceThumb({ url, caption, index }: { url: string; caption: string; index: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="lp-rp-evidence-item">
      <a href={evidenceSrc(url)} target="_blank" rel="noreferrer" className="lp-rp-evidence-img">
        {failed ? (
          <span className="lp-rp-evidence-missing">
            <ImageOff aria-hidden="true" />
            Foto tidak dapat dimuat
          </span>
        ) : (
          <img src={evidenceSrc(url)} alt={caption} loading="lazy" onError={() => setFailed(true)} />
        )}
      </a>
      <figcaption>
        {index + 1}. {caption}
      </figcaption>
    </figure>
  );
}

function PdfPreview({ doc }: { doc: ReportDocument }) {
  const evidence = doc.evidence || [];
  const shownEvidence = evidence.slice(0, MAX_PDF_EVIDENCE);
  const groups: Array<{ name: string; items: Array<{ item: (typeof evidence)[number]; index: number }> }> = [];
  shownEvidence.forEach((item, index) => {
    const last = groups[groups.length - 1];
    if (last && last.name === item.group) last.items.push({ item, index });
    else groups.push({ name: item.group, items: [{ item, index }] });
  });
  return (
    <article className="lp-rp-paper" aria-label="Pratinjau dokumen PDF">
      <header className="lp-rp-letterhead">
        <img src={cakraLogoUrl} alt="Logo Cakra Guard" />
        <div>
          <strong>CAKRA GUARD</strong>
          <span>Sistem Patroli &amp; Manajemen Keamanan</span>
          {doc.organization ? <b>{doc.organization}</b> : null}
        </div>
      </header>
      <div className="lp-rp-title">
        <h2>{doc.title}</h2>
        <p>Periode: {doc.period}</p>
        {doc.subtitle ? <p>{doc.subtitle}</p> : null}
      </div>

      {doc.summary?.length ? (
        <section className="lp-rp-section">
          <h3>Ringkasan</h3>
          <div className="lp-rp-summary">
            {doc.summary.map((item) => (
              <div key={item.label}>
                <span>{item.label}</span>
                <strong>{item.value}</strong>
                {item.detail ? <small>{item.detail}</small> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {doc.sections.map((section) => (
        <section className="lp-rp-section" key={section.title}>
          <div className="lp-rp-section-head">
            <h3>{section.title}</h3>
            <span>{section.rows.length} data</span>
          </div>
          {section.note ? <p className="lp-rp-note">{section.note}</p> : null}
          <div className="lp-rp-table-wrap">
            <table className="lp-rp-table">
              <thead>
                <tr>
                  {section.headers.map((header) => (
                    <th key={header}>{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {section.rows.length ? (
                  section.rows.slice(0, PREVIEW_ROW_LIMIT).map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {row.map((value, colIndex) => (
                        <td key={colIndex}>{value ?? ""}</td>
                      ))}
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={section.headers.length} className="lp-rp-empty">
                      Tidak ada data pada periode ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {section.rows.length > PREVIEW_ROW_LIMIT ? (
            <p className="lp-rp-note">
              Pratinjau menampilkan {PREVIEW_ROW_LIMIT} dari {section.rows.length} baris. File unduhan memuat semua baris.
            </p>
          ) : null}
        </section>
      ))}

      {shownEvidence.length ? (
        <section className="lp-rp-section">
          <div className="lp-rp-section-head">
            <h3>Lampiran Bukti Foto (Evidence)</h3>
            <span>{evidence.length} foto</span>
          </div>
          {evidence.length > shownEvidence.length ? (
            <p className="lp-rp-note">
              PDF memuat {shownEvidence.length} foto pertama; seluruh {evidence.length} tautan foto ada di Excel.
            </p>
          ) : null}
          {groups.map((group) => (
            <div key={group.name}>
              <h4 className="lp-rp-evidence-group">Bukti {group.name}</h4>
              <div className="lp-rp-evidence-grid">
                {group.items.map(({ item, index }) => (
                  <EvidenceThumb key={`${item.url}-${index}`} url={item.url} caption={item.caption} index={index} />
                ))}
              </div>
            </div>
          ))}
        </section>
      ) : (
        <section className="lp-rp-section">
          <h3>Lampiran Bukti Foto (Evidence)</h3>
          <p className="lp-rp-note">Tidak ada foto bukti pada periode ini.</p>
        </section>
      )}
      <footer className="lp-rp-footer">
        <span>Cakra Guard - {doc.title}</span>
        {doc.generatedAt ? <span>Dicetak {doc.generatedAt}</span> : null}
      </footer>
    </article>
  );
}

function ExcelPreview({ doc }: { doc: ReportDocument }) {
  const sheets = useMemo(() => buildReportSheets(doc), [doc]);
  const [active, setActive] = useState(0);
  const sheet = sheets[Math.min(active, sheets.length - 1)];
  return (
    <div className="lp-rp-excel" aria-label="Pratinjau file Excel">
      <div className="lp-rp-sheet">
        <table className="lp-rp-grid">
          <tbody>
            {sheet.preamble.map((row, index) => (
              <tr key={`p-${index}`} className={index === 0 ? "is-brand" : "is-preamble"}>
                <td colSpan={sheet.headers.length}>{row.join(" ")}</td>
              </tr>
            ))}
            <tr className="is-header">
              {sheet.headers.map((header) => (
                <td key={header}>{header}</td>
              ))}
            </tr>
            {sheet.rows.length ? (
              sheet.rows.slice(0, PREVIEW_ROW_LIMIT).map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((value, colIndex) => (
                    <td key={colIndex}>
                      {colIndex === sheet.linkColumn ? (
                        <a href={String(value)} target="_blank" rel="noreferrer">
                          Buka foto
                        </a>
                      ) : (
                        value
                      )}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={sheet.headers.length} className="lp-rp-empty">
                  Tidak ada data.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {sheet.rows.length > PREVIEW_ROW_LIMIT ? (
        <p className="lp-rp-note">
          Pratinjau menampilkan {PREVIEW_ROW_LIMIT} dari {sheet.rows.length} baris.
        </p>
      ) : null}
      <div className="lp-rp-sheet-tabs" role="tablist" aria-label="Sheet Excel">
        {sheets.map((item, index) => (
          <button
            key={item.name}
            type="button"
            role="tab"
            aria-selected={index === active}
            className={index === active ? "active" : ""}
            onClick={() => setActive(index)}
          >
            {item.name}
            <small>{item.rows.length}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

export function ReportPreviewDialog({
  open,
  onOpenChange,
  doc,
  loading,
  busy,
  progress,
  status,
  onDownload,
}: ReportPreviewProps) {
  const [tab, setTab] = useState<ExportFormat>("pdf");
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Pratinjau Laporan"
      description="Periksa isi laporan sebelum diunduh sebagai PDF atau Excel."
      maxWidthClass="max-w-4xl"
      panelClassName="lp-rp-dialog"
    >
      <div className="lp-rp-tabs" role="tablist" aria-label="Format pratinjau">
        <button type="button" role="tab" aria-selected={tab === "pdf"} className={tab === "pdf" ? "active" : ""} onClick={() => setTab("pdf")}>
          <FileText aria-hidden="true" /> Tampilan PDF
        </button>
        <button type="button" role="tab" aria-selected={tab === "excel"} className={tab === "excel" ? "active" : ""} onClick={() => setTab("excel")}>
          <FileSpreadsheet aria-hidden="true" /> Tampilan Excel
        </button>
      </div>

      <div className="lp-rp-body">
        {loading || !doc ? (
          <p className="lp-rp-loading">Memuat data laporan…</p>
        ) : tab === "pdf" ? (
          <PdfPreview doc={doc} />
        ) : (
          <ExcelPreview doc={doc} />
        )}
      </div>

      {progress ? <p className="lp-rp-progress" role="status">{progress}</p> : null}
      {status ? (
        <p className={`lp-download-note lp-download-note--${status.tone}`} role="status">
          {status.message}
        </p>
      ) : null}

      <div className="lp-rp-actions">
        <button type="button" className="lp-rp-btn" onClick={() => onDownload("excel")} disabled={!doc || loading || busy !== null}>
          <FileSpreadsheet aria-hidden="true" />
          {busy === "excel" ? "Menyiapkan…" : "Unduh Excel"}
        </button>
        <button type="button" className="lp-rp-btn lp-rp-btn--primary" onClick={() => onDownload("pdf")} disabled={!doc || loading || busy !== null}>
          <FileText aria-hidden="true" />
          {busy === "pdf" ? "Menyiapkan…" : "Unduh PDF"}
        </button>
      </div>
    </Dialog>
  );
}
