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
