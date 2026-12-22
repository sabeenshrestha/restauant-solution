import { DirectoryError } from './staff-directory.mjs';

// Bound actual bytes even when Content-Length is absent or inaccurate.
export async function readDirectoryBody(req) {
  const reader = req.body?.getReader();
  if (!reader) throw new DirectoryError(400, 'Send JSON membership details.');
  let size = 0, text = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) {
        await reader.cancel().catch(() => {});
        throw new DirectoryError(413, 'Membership details are too large.');
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof DirectoryError) throw error;
    throw new DirectoryError(400, 'Invalid JSON.');
  } finally { reader.releaseLock(); }
}
