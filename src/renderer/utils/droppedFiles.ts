/** Uploads files dropped on the window one at a time, and says in plain words what couldn't be added. */
export async function uploadDroppedFiles(
  files: FileList,
  upload: (filePath: string) => Promise<unknown>,
): Promise<{ added: string[]; problem: string }> {
  // The list empties once the drop event is over, so copy it (and the paths) before waiting on anything.
  const dropped = Array.from(files).map((file) => ({ name: file.name, filePath: window.api.documents.pathForFile(file) }));
  const added: string[] = [];
  const refused = new Map<string, string[]>(); // why → which files
  for (const { name, filePath } of dropped) {
    try {
      // Something dragged straight out of an email or a web page has no file on this computer yet.
      if (!filePath) throw new Error('Save it to your computer first, then drag it here.');
      await upload(filePath);
      added.push(name);
    } catch (err: any) {
      const why = String(err?.message || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      const reason = why || 'Please try again.';
      refused.set(reason, [...(refused.get(reason) || []), name]);
    }
  }
  const problem = [...refused].map(([reason, names]) => `Not added: ${names.join(', ')}. ${reason}`).join(' ');
  return { added, problem };
}

/** The words on a PDF's first pages, to help tell what kind of document it is ('' for a scan or on any trouble). */
async function firstPagesText(file: File): Promise<string> {
  if (!/\.pdf$/i.test(file.name) || file.size > 25 * 1024 * 1024) return '';
  try {
    const { loadPdf } = await import('../components/pdf/pdfjs');
    const pdf = await loadPdf(new Uint8Array(await file.arrayBuffer()));
    try {
      let text = '';
      for (let n = 1; n <= Math.min(pdf.numPages, 3); n++) {
        const content = await (await pdf.getPage(n)).getTextContent();
        text += ` ${content.items.map((item: any) => item.str || '').join(' ')}`;
      }
      return text.slice(0, 20000);
    } finally {
      pdf.loadingTask.destroy().catch(() => {});
    }
  } catch {
    return '';
  }
}

export type FiledDrop = Awaited<ReturnType<typeof window.api.documents.dropIn>> & { name: string };

/**
 * Files dropped anywhere on a chart: each is filed under the kind PocketChart can tell it is.
 * Returns what was filed (with any intake answers to check) and, in plain words, what wasn't.
 */
export async function dropIntoChart(files: FileList, clientId: number): Promise<{ filed: FiledDrop[]; problem: string }> {
  const dropped = Array.from(files);
  const texts = new Map<string, Promise<string>>();
  const paths = new Map<string, File>();
  for (const file of dropped) {
    const filePath = window.api.documents.pathForFile(file);
    if (filePath) { paths.set(filePath, file); texts.set(filePath, firstPagesText(file)); }
  }
  const filed: FiledDrop[] = [];
  const { problem } = await uploadDroppedFiles(files, async (filePath) => {
    const result = await window.api.documents.dropIn({ clientId, filePath, text: await texts.get(filePath) });
    filed.push({ ...result, name: paths.get(filePath)?.name || result.document.original_name });
  });
  return { filed, problem };
}
