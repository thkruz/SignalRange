/** Where a local server reads and writes a layout file: see scripts/site3d-layout-save.mjs */
export const SAVE_PATH = '/__site3d/layout/';

export const fileName = (site: string): string => `${site}.json`;

export function download(site: string, text: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  link.download = fileName(site);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** The layout file as the repo holds it now; nothing where no server offers it (scripts/site3d-layout-save.mjs) */
export async function loadFromRepo(site: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${SAVE_PATH}${site}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });

    // A static site answers its own page or a 404 here
    return response.ok && response.headers.get('content-type')?.startsWith('application/json') ? await response.text() : undefined;
  } catch {
    return undefined;
  }
}

/** Says what became of the file. Without the dev server nothing answers and only the download is left. */
export async function saveToRepo(site: string, text: string): Promise<{ written: boolean; message: string }> {
  try {
    const response = await fetch(`${SAVE_PATH}${site}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text });
    const answer = (await response.json()) as { file?: string; error?: string };
    if (response.ok && answer.file) return { written: true, message: `Downloaded, and written to ${answer.file}.` };

    return { written: false, message: `Downloaded. Not written to the repo: ${answer.error ?? response.status}.` };
  } catch {
    return { written: false, message: 'Downloaded. No dev server here, so the repo file is unchanged.' };
  }
}
