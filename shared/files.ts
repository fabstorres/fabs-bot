export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  const megabytes = (n / 1024 / 1024).toFixed(1);
  if (Number(megabytes) < 1000) return `${megabytes} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}
