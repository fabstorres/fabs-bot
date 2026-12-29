import { Marked, type Token, type Tokens } from "marked";
import { Fragment, useMemo, type ReactNode } from "react";
import { Linking, ScrollView, Text, useWindowDimensions, View } from "react-native";
import type { Bot } from "../../../shared/types";
import { openDirect } from "@/chat";
import { useStore } from "@/store";
import { cn } from "@/lib/utils";

const marked = new Marked({ gfm: true, breaks: true });
const MENTION = /<@([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})>/g;
const MONO = { fontFamily: "Menlo" };
const BODY = "text-[17px] leading-6";
const OPENABLE = /^(https?:|mailto:|tel:)/i;

type Tone = "bot" | "user";

function Link({ href, tone, children }: { href: string; tone: Tone; children: ReactNode }) {
  if (!OPENABLE.test(href)) return <Text>{children}</Text>;
  return (
    <Text accessibilityRole="link" className={cn("underline", tone === "bot" && "text-blue-600 dark:text-blue-400")} onPress={() => void Linking.openURL(href).catch(() => null)}>
      {children}
    </Text>
  );
}

export function Mentions({ text, bots }: { text: string; bots: Bot[] }) {
  const pieces: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(MENTION)) {
    const bot = bots.find((b) => b.id === m[1]);
    pieces.push(text.slice(last, m.index));
    pieces.push(
      bot ? (
        <Text key={m.index} className="font-semibold" onPress={() => void openDirect(bot.id)}>
          @{bot.name}
        </Text>
      ) : (
        "@deleted bot"
      ),
    );
    last = m.index + m[0].length;
  }
  pieces.push(text.slice(last));
  return <>{pieces}</>;
}

function Inline({ tokens, tone, bots }: { tokens: Token[]; tone: Tone; bots: Bot[] }) {
  return (
    <>
      {tokens.map((t, i) => {
        switch (t.type) {
          case "text":
            return "tokens" in t && t.tokens?.length ? <Inline key={i} tokens={t.tokens} tone={tone} bots={bots} /> : <Mentions key={i} text={t.text} bots={bots} />;
          case "strong":
            return (
              <Text key={i} className="font-semibold">
                <Inline tokens={(t as Tokens.Strong).tokens} tone={tone} bots={bots} />
              </Text>
            );
          case "em":
            return (
              <Text key={i} className="italic">
                <Inline tokens={(t as Tokens.Em).tokens} tone={tone} bots={bots} />
              </Text>
            );
          case "del":
            return (
              <Text key={i} className="line-through">
                <Inline tokens={(t as Tokens.Del).tokens} tone={tone} bots={bots} />
              </Text>
            );
          case "codespan":
            return (
              <Text key={i} style={MONO} className={tone === "user" ? "bg-bubble-foreground/15" : "bg-background"}>
                {` ${(t as Tokens.Codespan).text} `}
              </Text>
            );
          case "link":
            return (
              <Link key={i} href={(t as Tokens.Link).href} tone={tone}>
                <Inline tokens={(t as Tokens.Link).tokens} tone={tone} bots={bots} />
              </Link>
            );
          case "image":
            return (
              <Link key={i} href={(t as Tokens.Image).href} tone={tone}>
                {(t as Tokens.Image).text || (t as Tokens.Image).href}
              </Link>
            );
          case "checkbox":
            return null;
          case "br":
            return "\n";
          case "escape":
            return (t as Tokens.Escape).text;
          default:
            return "raw" in t ? t.raw : "";
        }
      })}
    </>
  );
}

const columnWidth = (cells: Tokens.TableCell[]) => Math.min(240, Math.max(72, Math.max(...cells.map((c) => c.text.length)) * 9 + 24));

function Table({ token, tone, bots, text }: { token: Tokens.Table; tone: Tone; bots: Bot[]; text: string }) {
  const { fontScale } = useWindowDimensions();
  const widths = token.header.map((_, i) => columnWidth([token.header[i]!, ...token.rows.map((r) => r[i]).filter((c): c is Tokens.TableCell => !!c)]));
  const row = (cells: Tokens.TableCell[], header: boolean, key: number) => (
    <View key={key} className={cn("flex-row", header ? "bg-background/60" : "border-t border-border")}>
      {cells.map((cell, i) => (
        <Text key={i} selectable style={{ width: widths[i]! * fontScale }} className={cn("px-3 py-2 text-[15px]", text, header && "font-semibold", cell.align === "right" && "text-right", cell.align === "center" && "text-center")}>
          <Inline tokens={cell.tokens} tone={tone} bots={bots} />
        </Text>
      ))}
    </View>
  );
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1 grow-0 rounded-xl border border-border">
      <View>
        {row(token.header, true, -1)}
        {token.rows.map((cells, i) => row(cells, false, i))}
      </View>
    </ScrollView>
  );
}

function Blocks({ tokens, tone, bots, text }: { tokens: Token[]; tone: Tone; bots: Bot[]; text: string }) {
  return (
    <>
      {tokens.map((t, i) => (
        <Fragment key={i}>{block(t, tone, bots, text)}</Fragment>
      ))}
    </>
  );
}

function block(t: Token, tone: Tone, bots: Bot[], text: string): ReactNode {
  switch (t.type) {
    case "space":
    case "def":
    case "checkbox":
      return null;
    case "paragraph":
    case "text":
      return (
        <Text selectable className={cn(BODY, text)}>
          {"tokens" in t && t.tokens ? <Inline tokens={t.tokens} tone={tone} bots={bots} /> : (t as Tokens.Text).text}
        </Text>
      );
    case "heading":
      return (
        <Text selectable role="heading" className={cn("font-semibold", (t as Tokens.Heading).depth <= 2 ? "text-xl" : BODY, text)}>
          <Inline tokens={(t as Tokens.Heading).tokens} tone={tone} bots={bots} />
        </Text>
      );
    case "code":
      return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className={cn("-mx-1 grow-0 rounded-xl", tone === "user" ? "bg-bubble-foreground/10" : "bg-background")}>
          <Text selectable style={MONO} className={cn("p-3 text-[13px]", text)}>
            {(t as Tokens.Code).text}
          </Text>
        </ScrollView>
      );
    case "blockquote":
      return (
        <View className="gap-2 border-l-2 border-border pl-3 opacity-80">
          <Blocks tokens={(t as Tokens.Blockquote).tokens} tone={tone} bots={bots} text={text} />
        </View>
      );
    case "list": {
      const list = t as Tokens.List;
      const first = typeof list.start === "number" ? list.start : 1;
      return (
        <View className="gap-1">
          {list.items.map((item, i) => (
            <View key={i} className="flex-row gap-2">
              <Text className={cn("min-w-4 opacity-60", BODY, text)}>{item.task ? (item.checked ? "☑" : "☐") : list.ordered ? `${first + i}.` : "•"}</Text>
              <View className="min-w-0 shrink gap-1">
                <Blocks tokens={item.tokens} tone={tone} bots={bots} text={text} />
              </View>
            </View>
          ))}
        </View>
      );
    }
    case "table":
      return <Table token={t as Tokens.Table} tone={tone} bots={bots} text={text} />;
    case "hr":
      return <View className="my-1 h-px bg-border" />;
    default:
      return "raw" in t && t.raw.trim() ? (
        <Text selectable className={cn(BODY, text)}>
          {t.raw.trim()}
        </Text>
      ) : null;
  }
}

export function Markdown({ source, tone }: { source: string; tone: Tone }) {
  const bots = useStore((s) => s.bots);
  const tokens = useMemo(() => marked.lexer(source), [source]);
  const text = tone === "user" ? "text-bubble-foreground" : "text-foreground";
  return (
    <View className="gap-2">
      <Blocks tokens={tokens} tone={tone} bots={bots} text={text} />
    </View>
  );
}
