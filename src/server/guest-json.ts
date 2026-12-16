export async function boundedGuestJson(req: Request, maximum = 96 * 1024) {
  const reader = req.body?.getReader();
  if (!reader) return { value: null, tooLarge: false };
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximum) {
        await reader.cancel().catch(() => {});
        return { value: null, tooLarge: true };
      }
      text += decoder.decode(value, { stream: true });
    }
    return { value: JSON.parse(text + decoder.decode()) as unknown, tooLarge: false };
  } catch {
    return { value: null, tooLarge: false };
  } finally {
    reader.releaseLock();
  }
}
