export async function loadNodePlugin(_id: string, bytes: Buffer): Promise<unknown> {
  return (await import(`data:text/javascript;base64,${bytes.toString('base64')}`)).default
}
