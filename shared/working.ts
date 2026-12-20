const LABELS: [RegExp, string][] = [
  [/^(Read|Glob|Grep|LS|List|NotebookRead|read_file|glob|grep|list_directory)$/i, "Checking files"],
  [/^(Write|Edit|MultiEdit|NotebookEdit|write_file|replace|apply_patch)$/i, "Updating files"],
  [/^(Bash|Shell|exec|exec_command|run_shell_command|command)$/i, "Working on it"],
  [/^(WebSearch|WebFetch|Web search|web_search|web_fetch|google_web_search)$/i, "Searching the web"],
  [/^(Task|Agent)$/i, "Getting help"],
  [/^(TodoWrite|Plan|update_plan)$/i, "Planning next steps"],
  [/^screen_/, "Browsing the web"],
  [/^computer_/, "Using its computer"],
  [/^share_file$/, "Sharing a file"],
  [/^show_html$/, "Building a visual"],
  [/^(schedule_routine|list_routines|delete_routine)$/, "Setting up a routine"],
  [/^(list_threads|read_thread)$/, "Catching up on chats"],
  [/^(send_webhook|setup_webhook)$/, "Setting up a webhook"],
  [/^(tool_search|tool_call)$/, "Working on it"],
];

/** A plain-English phrase for a running tool call, safe to show in chat. */
export function workingLabel(toolName: string): string {
  const [server, tool] = toolName.includes(" · ") ? toolName.split(" · ", 2) : ["", toolName];
  if (server && server !== "fabsbot") return `Using ${server}`;
  return LABELS.find(([pattern]) => pattern.test(tool!.trim()))?.[1] ?? "Working";
}
