const [url, threadId, word, delayArg, pidArg] = process.argv.slice(2);
const delay = Number(delayArg);
const t0 = Date.now();
let seenAt = 0;
let afterSeq = Number(process.env.AFTER ?? 0);
while (Date.now() - t0 < 120_000) {
  const msgs = (await (await fetch(`${url}/api/threads/${threadId}/messages`)).json()) as any[];
  const reply = msgs.filter((m) => m.author === "bot" && m.seq > afterSeq).at(-1);
  const text = reply?.parts.map((p: any) => p.text ?? "").join("") ?? "";
  if (!seenAt && text.includes(word)) {
    seenAt = Date.now();
    console.log(`saw ${word} in a ${reply.status} reply`);
    if (pidArg) {
      await Bun.sleep(delay);
      process.kill(Number(pidArg), "SIGTERM");
      console.log(`sent SIGTERM ${delay}ms after the text`);
      break;
    }
  }
  if (seenAt && reply.status !== "streaming") {
    console.log(`status ${reply.status} ${Date.now() - seenAt}ms after the text`);
    break;
  }
  await Bun.sleep(15);
}
