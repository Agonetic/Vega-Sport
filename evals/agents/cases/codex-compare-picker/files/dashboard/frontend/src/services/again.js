// One more try after a failed read, never for a refusal (4xx).
export async function again(read, wait = 400) {
  try {
    return await read();
  } catch (e) {
    if (e.status >= 400 && e.status < 500) throw e;
    await new Promise((r) => setTimeout(r, wait));
    return read();
  }
}
