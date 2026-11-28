"use client";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

/** Header button: shows a QR code that opens /add on a phone on the same WiFi. */
export function AddKnowledgeQr({ lanUrl }: { lanUrl: string | null }) {
  const [open, setOpen] = useState(false);
  const [svg, setSvg] = useState("");
  const url = lanUrl ? `${lanUrl}/add` : null;

  useEffect(() => {
    if (!open || !url) return;
    QRCode.toString(url, { type: "svg", margin: 1, width: 240 }).then(setSvg).catch(() => setSvg(""));
  }, [open, url]);

  return (
    <>
      <button className="rounded bg-emerald-700 px-3 py-1 text-white" onClick={() => setOpen(true)}>
        + Add knowledge
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setOpen(false)}>
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-xl font-bold">Add knowledge from a phone</h2>
            <p className="mt-1 text-sm text-zinc-600">Anyone on the same WiFi can scan this and add a fact, a person or a favourite. It shows up here in a few seconds.</p>
            {url ? (
              <>
                {/* eslint-disable-next-line react/no-danger */}
                <div className="mx-auto my-4 w-60" dangerouslySetInnerHTML={{ __html: svg }} />
                <p className="break-all font-mono text-sm">{url}</p>
              </>
            ) : (
              <p className="my-6 text-sm text-amber-700">This laptop isn&apos;t on a network, so phones can&apos;t reach it. You can still add knowledge here.</p>
            )}
            <div className="mt-4 flex justify-center gap-3">
              <a className="rounded-lg bg-emerald-700 px-4 py-2 text-white" href="/add" target="_blank" rel="noreferrer">Open here</a>
              <button className="rounded-lg border px-4 py-2" onClick={() => setOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
