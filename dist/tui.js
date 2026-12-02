import { randomUUID } from "node:crypto";
import { Plugin } from "@opencode/plugin/tui";
import { basename, isAbsolute, join } from "node:path";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
// src/domain/attention.ts
var ATTENTION_META = {
	permission: {
		priority: "high",
		tags: ["warning"]
	},
	question: {
		priority: "high",
		tags: ["question"]
	},
	idle: {
		priority: "default",
		tags: ["white_check_mark"]
	},
	fail: {
		priority: "high",
		tags: ["x"]
	}
};
/** `error.message` of a failed execution, accepting a plain string too. */
function errorMessage$3(error) {
	if (!error) return "";
	if (typeof error === "string") return error.trim();
	if (typeof error === "object" && "message" in error) return String(error.message ?? "").trim();
	return "";
}
// src/domain/text.ts
/** ntfy's default body limit headroom (4096 minus framing). */
var DEFAULT_MAX_MESSAGE_BYTES = 3800;
/** Resolve a configured `maxMessageBytes` value to a positive integer. */
function normalizeMaxMessageBytes(value) {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_MAX_MESSAGE_BYTES;
}
/**
* Cap a string to `max` UTF-8 bytes, cutting at a word boundary if possible.
*/
function capBytes(text, max) {
	const value = String(text ?? "");
	if (Buffer.byteLength(value, "utf8") <= max) return value;
	const limit = Math.max(1, max - 3);
	const cut = Buffer.from(value, "utf8").subarray(0, limit).toString("utf8").replace(/\ufffd+$/, "");
	const space = cut.lastIndexOf(" ");
	return `${space > limit * .6 ? cut.slice(0, space) : cut}…`;
}
// src/domain/messages.ts
var AGENT_TEXT_MAX_BYTES = 400;
function optionLine(question) {
	return question.options.map((option, i) => `${i + 1}) ${option.label}`).join("  ");
}
function questionHint(questions) {
	if (questions.length === 1) {
		const multi = questions[0].multiple ? " (join multi-select with \"+\")" : "";
		return `_Tap the notification to reply by text: a number${questions[0].custom ? ", a label, or your own text" : " or a label"}${multi}, or "skip" to dismiss._`;
	}
	return "_Tap the notification to reply by text: one answer per question, comma-separated (e.g. \"1,2\"), \"+\" joins multi-select, empty or \"skip\" skips a question._";
}
/**
* Build the markdown push body for a question request (a form or a single
* question). `maxBytes` caps the body (ntfy counts bytes, not chars); `hint`
* adds the "how to reply" line only when the push carries reply buttons.
*/
function formatQuestionMessage(questions, agentText, { maxBytes = DEFAULT_MAX_MESSAGE_BYTES, hint = true } = {}) {
	const lines = [];
	if (agentText) lines.push(capBytes(agentText, AGENT_TEXT_MAX_BYTES), "");
	if (questions.length === 1) lines.push(`**${questions[0].question}**`, optionLine(questions[0]));
	else questions.forEach((question, i) => {
		const multi = question.multiple ? " *(multi)*" : "";
		lines.push(`**Q${i + 1}: ${question.question}**${multi}`, optionLine(question));
	});
	if (hint) lines.push("", questionHint(questions));
	return capBytes(lines.join("\n"), maxBytes);
}
/** Build the markdown push body for a permission request. */
function formatPermissionMessage(request, agentText, { maxBytes = DEFAULT_MAX_MESSAGE_BYTES, hint = true } = {}) {
	const lines = [];
	if (agentText) lines.push(capBytes(agentText, AGENT_TEXT_MAX_BYTES), "");
	const patterns = request.patterns.map((pattern) => `\`${pattern}\``).join(", ");
	lines.push(`**Permission requested: ${request.permission}**`);
	if (patterns) lines.push(patterns);
	if (hint) lines.push("", "_Tap the notification to reply by text: \"yes\" (once), \"always\", or \"no\" (optionally \"no: reason\")._");
	return capBytes(lines.join("\n"), maxBytes);
}
/** Build the push body for a completed task: the agent's last message. */
function formatIdleMessage(agentText, maxBytes = DEFAULT_MAX_MESSAGE_BYTES) {
	const text = String(agentText ?? "").trim();
	return text ? capBytes(text, maxBytes) : "";
}
// src/domain/redact.ts
var PRESETS = {
	tokens: /(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|tk_[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._~+/=-]+)/g,
	emails: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
	urls: /https?:\/\/[^\s<>"'`]+/g,
	"abs-paths": /(?<![\w.:/-])\/(?:[A-Za-z0-9._@+-]+\/)*[A-Za-z0-9._@+-]+/g
};
var ALLOWED_FLAGS = /* @__PURE__ */ new Set([
	"i",
	"m",
	"s",
	"u",
	"g"
]);
var UNSUPPORTED_FLAGS = /* @__PURE__ */ new Set(["y"]);
/**
* Split a `/source/flags` key. The closing slash is the last unescaped one, so
* a regex containing `\/` parses as expected.
*/
function parsePatternKey(key) {
	const text = String(key);
	if (!text.startsWith("/")) return { error: "must be written as /pattern/flags" };
	let close = -1;
	for (let i = text.length - 1; i > 0; i--) {
		if (text[i] !== "/") continue;
		let backslashes = 0;
		for (let j = i - 1; j >= 0 && text[j] === "\\"; j--) backslashes++;
		if (backslashes % 2 === 0) {
			close = i;
			break;
		}
	}
	if (close <= 0) return { error: "closing / is missing" };
	const source = text.slice(1, close);
	const flags = text.slice(close + 1);
	if (!source) return { error: "empty pattern" };
	for (const flag of flags) {
		if (UNSUPPORTED_FLAGS.has(flag)) return { error: `unsupported flag "${flag}"` };
		if (!ALLOWED_FLAGS.has(flag)) return { error: `unknown flag "${flag}"` };
	}
	return {
		source,
		flags
	};
}
function isRecord$1(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
* Compile a `redact` block into an ordered rule list.
*/
function compileRedact(raw = {}) {
	const rules = [];
	const warnings = [];
	const input = isRecord$1(raw) ? raw : {};
	const presets = input.presets;
	if (isRecord$1(presets)) for (const [name, replacement] of Object.entries(presets)) {
		const pattern = PRESETS[name];
		if (!pattern) {
			warnings.push(`unknown redact preset "${name}" - skipped`);
			continue;
		}
		rules.push({
			pattern,
			replacement: String(replacement),
			literal: true
		});
	}
	const patterns = input.patterns;
	if (isRecord$1(patterns)) for (const [key, replacement] of Object.entries(patterns)) {
		const parsed = parsePatternKey(key);
		if (parsed.error) {
			warnings.push(`invalid redact pattern "${key}" (${parsed.error}) - skipped`);
			continue;
		}
		const flags = parsed.flags?.includes("g") ? parsed.flags : `${parsed.flags ?? ""}g`;
		let pattern;
		try {
			pattern = new RegExp(parsed.source ?? "", flags);
		} catch (err) {
			warnings.push(`invalid redact pattern "${key}" (${errorMessage$2(err)}) - skipped`);
			continue;
		}
		rules.push({
			pattern,
			replacement: String(replacement),
			literal: false
		});
	}
	return {
		rules,
		warnings
	};
}
/** Apply the compiled rules to a string. `$` is never special in presets. */
function applyRedact(text, rules) {
	let out = String(text ?? "");
	if (!rules?.length || !out) return out;
	for (const rule of rules) out = rule.literal ? out.replace(rule.pattern, () => rule.replacement) : out.replace(rule.pattern, rule.replacement);
	return out;
}
function errorMessage$2(error) {
	if (error instanceof Error) return error.message;
	return String(error);
}
// src/domain/options.ts
var FULL_TEXT = "{full}";
var TITLE_SESSION = "{session}";
var TITLE_PROJECT = "{project}";
var DEFAULT_EVENTS = {
	idle: true,
	fail: true,
	question: true,
	permission: true
};
var DEFAULT_PROJECT_INCLUDE = ["*"];
function hasOwn(object, key) {
	return typeof object === "object" && object !== null && Object.prototype.hasOwnProperty.call(object, key);
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** A `*Text` value: `false` (empty), the literal `{full}`, or a static string. */
function resolveTextValue(rawSend, name) {
	if (!hasOwn(rawSend, name)) return FULL_TEXT;
	const value = rawSend[name];
	if (value === false || value == null) return false;
	return String(value);
}
/** A `*Btns` value; enabled unless explicitly `false`. */
function resolveBtnsValue(rawSend, name) {
	return hasOwn(rawSend, name) ? rawSend[name] !== false : true;
}
function resolveTitleValue(rawSend) {
	if (!hasOwn(rawSend, "title")) return TITLE_SESSION;
	const value = rawSend.title;
	if (value === false) return false;
	if (value == null) return TITLE_SESSION;
	return String(value);
}
function resolveEvents(rawEvents) {
	const events = { ...DEFAULT_EVENTS };
	if (isRecord(rawEvents)) {
		for (const key of Object.keys(DEFAULT_EVENTS)) if (hasOwn(rawEvents, key)) events[key] = rawEvents[key] !== false;
	}
	return events;
}
function globList(value, fallback) {
	if (Array.isArray(value)) return value.map(String);
	if (typeof value === "string") return [value];
	return fallback;
}
function resolveProjects(rawProjects) {
	const input = isRecord(rawProjects) ? rawProjects : {};
	return {
		include: globList(input.include, DEFAULT_PROJECT_INCLUDE),
		exclude: globList(input.exclude, [])
	};
}
/**
* Resolve the `send` sub-block. Returns the normalized options plus the
* non-fatal warnings produced while compiling redaction rules.
*/
function resolveSend(rawSend = {}) {
	const input = isRecord(rawSend) ? rawSend : {};
	const redact = compileRedact(input.redact);
	return {
		send: {
			texts: {
				question: resolveTextValue(input, "questionText"),
				permission: resolveTextValue(input, "permissionText"),
				idle: resolveTextValue(input, "idleText"),
				fail: resolveTextValue(input, "failText")
			},
			btns: {
				question: resolveBtnsValue(input, "questionBtns"),
				permission: resolveBtnsValue(input, "permissionBtns")
			},
			title: resolveTitleValue(input),
			events: resolveEvents(input.events),
			redact: { rules: redact.rules },
			projects: resolveProjects(input.projects)
		},
		warnings: redact.warnings
	};
}
/** Resolve a `*Text` value against the event's `{full}` content. */
function resolveText(spec, full) {
	if (spec === false || spec === void 0 || spec === null) return "";
	if (spec === "{full}") return String(full ?? "");
	return String(spec);
}
/** Basename of an absolute directory, `""` when there is nothing usable. */
function projectName(directory) {
	const value = String(directory ?? "").trim();
	if (!value) return "";
	const name = basename(value);
	return name === "/" || name === "." ? "" : name;
}
/**
* True when the title is derived from the session, so it may not exist yet
* (OpenCode generates a new session's title asynchronously) and is worth
* re-resolving before publishing. A literal title or `false` never is.
*/
function titleUsesSession(spec) {
	return spec === TITLE_SESSION || spec === TITLE_PROJECT || spec === void 0 || spec === null;
}
/**
* Resolve the push title. `{session}` is the session title with `opencode` as
* the fallback; `{project}` puts the session directory's basename in front of
* the same chain.
*/
function resolveNotificationTitle(spec, session = {}) {
	if (spec === false) return "";
	const fallback = String(session.sessionTitle || "opencode");
	if (spec === TITLE_SESSION || spec === void 0 || spec === null) return fallback;
	if (spec === TITLE_PROJECT) return String(projectName(session.directory) || fallback);
	return String(spec);
}
var globCache = /* @__PURE__ */ new Map();
function globToRegExp(glob) {
	const cached = globCache.get(glob);
	if (cached) return cached;
	const source = String(glob).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
	const pattern = new RegExp(`^${source}$`);
	globCache.set(glob, pattern);
	return pattern;
}
function matches(patterns, value) {
	return patterns.some((glob) => globToRegExp(glob).test(value));
}
/**
* `allowed = matches(include) && !matches(exclude)`, matched against the
* session's absolute directory. An unknown location is never filtered out.
*/
function allowProject(projects, directory) {
	const value = String(directory ?? "");
	if (!value) return true;
	if (!matches(projects?.include ?? DEFAULT_PROJECT_INCLUDE, value)) return false;
	return !matches(projects?.exclude ?? [], value);
}
function normalizeMaxBytes(value) {
	return normalizeMaxMessageBytes(value);
}
// src/domain/replies.ts
var REPLY_TAG_PATTERN = /^([0-9a-f]{6})\s+(\S[\s\S]*)$/;
/** Parse a permission reply: "yes"/"always"/"no" (case-insensitive). */
function parsePermissionReply(text) {
	const [head, ...rest] = String(text ?? "").trim().split(/\s*[:\s]\s*/);
	const word = head.toLowerCase();
	const feedback = rest.join(" ").trim();
	if (word === "no" || word === "n" || word === "reject" || word === "deny") return feedback ? {
		reply: "reject",
		message: feedback
	} : { reply: "reject" };
	if (word === "always" || word === "a" || word === "forever") return { reply: "always" };
	if (word === "yes" || word === "y" || word === "once" || word === "ok" || word === "allow") return { reply: "once" };
	return null;
}
function parseSelection(token, question) {
	const options = question.options;
	const index = Number(token);
	if (Number.isInteger(index) && index >= 1 && index <= options.length) return options[index - 1].label;
	return options.find((option) => option.label.toLowerCase() === token.toLowerCase())?.label ?? null;
}
function parsePart(part, question) {
	if (part === "") return [];
	const labels = part.split("+").map((token) => token.trim()).map((token) => parseSelection(token, question));
	if (labels.some((label) => label === null)) return null;
	if (labels.length > 1 && !question.multiple) return null;
	return labels;
}
/**
* Parse a question reply against the request's questions (a request can hold
* several questions - a form - and must be answered in one go).
*
* Accepted shapes:
*   - "skip" / "reject" / "cancel" to dismiss the request
*   - single question: option number ("2"), option label, several numbers
*     joined with "+" when multi-select ("1+3"), or free text when the
*     question allows custom answers
*   - multiple questions: one answer per question, comma-separated in order
*     ("1,2" or "1+3,skip"); an empty part leaves that question unanswered
*/
function parseQuestionReply(text, questions) {
	const trimmed = String(text ?? "").trim();
	if (/^(skip|reject|cancel|dismiss)$/i.test(trimmed)) return { reject: true };
	if (questions.length === 1) {
		const part = parsePart(trimmed, questions[0]);
		if (part) return { answers: [part] };
		if (questions[0].custom) {
			const tokens = trimmed.split("+").map((token) => token.trim());
			if (!(tokens.length > 1 && tokens.every((token) => parseSelection(token, questions[0]) !== null))) return { answers: [[trimmed]] };
		}
		return null;
	}
	const parts = trimmed.split(",").map((part) => part.trim());
	if (parts.length !== questions.length) return null;
	const answers = parts.map((part, i) => {
		if (/^(skip|)$/i.test(part)) return [];
		return parsePart(part, questions[i]);
	});
	if (answers.some((answer) => answer === null)) return null;
	return { answers };
}
var ACTION_LABEL_MAX_CHARS = 24;
function actionLabel(text) {
	const value = String(text ?? "").trim();
	if (value.length <= ACTION_LABEL_MAX_CHARS) return value;
	return `${value.slice(0, ACTION_LABEL_MAX_CHARS)}...`;
}
/**
* Notification action buttons for a permission request: tapping one POSTs
* "tag reply" to the topic, so the answer is routed back to this exact
* request. "Always" is only offered when the request lists patterns to
* persist.
*/
function permissionActions(request, tag) {
	const actions = [{
		label: "Approve once",
		body: `${tag} yes`
	}];
	if (request.always.length > 0) actions.push({
		label: "Always",
		body: `${tag} always`
	});
	actions.push({
		label: "Reject",
		body: `${tag} no`
	});
	return actions;
}
/**
* Notification action buttons for a question: one button per option, posting
* "tag number". Only single questions get buttons (forms and multi-select need
* a typed reply), and ntfy allows at most three buttons.
*/
function questionActions(questions, tag) {
	if (questions.length !== 1) return [];
	const question = questions[0];
	if (question.multiple) return [];
	return question.options.slice(0, 3).map((option, i) => ({
		label: actionLabel(option.label),
		body: `${tag} ${i + 1}`
	}));
}
/**
* Turn the reply channel's per-question answer arrays into the keyed answer
* object a V2 form expects, using the field order from the original form.
*/
function answersToForm(answers, fields) {
	const result = {};
	answers.forEach((answer, index) => {
		const field = fields[index];
		if (!field || answer == null) return;
		if (field.type === "multiselect") {
			result[field.key] = answer.map((label) => {
				const option = field.options.find((item) => item.label === label || item.value === label);
				return option ? option.value : label;
			});
			return;
		}
		if (field.type === "boolean") {
			result[field.key] = /^(yes|true|1)$/i.test(answer[0] ?? "");
			return;
		}
		if (field.type === "number" || field.type === "integer") {
			const value = Number(answer[0]);
			result[field.key] = Number.isNaN(value) ? answer[0] : value;
			return;
		}
		if (field.options.length > 0) {
			const option = field.options.find((item) => item.label === answer[0] || item.value === answer[0]);
			result[field.key] = option ? option.value : answer[0];
			return;
		}
		result[field.key] = answer[0];
	});
	return result;
}
// src/application/coalesce.ts
var BATCH_MS = 5e3;
var DEDUPE_MS = 6e4;
var SEPARATOR = "\n\n---\n\n";
var SEPARATOR_BYTES = Buffer.byteLength(SEPARATOR, "utf8");
var PRIORITY_RANK = {
	min: 1,
	low: 2,
	default: 3,
	high: 4,
	urgent: 5,
	max: 5
};
function priorityRank(priority) {
	if (typeof priority === "number" && Number.isFinite(priority)) return Math.min(5, Math.max(1, Math.round(priority)));
	return PRIORITY_RANK[String(priority)] ?? PRIORITY_RANK.default;
}
function keyOf(item) {
	return `${item.lateTitle?.sessionID ?? ""}\u0000${item.title ?? ""}\u0000${item.message ?? ""}`;
}
function createPushCoalescer({ send, onSent = () => {}, batchMs = BATCH_MS, dedupeMs = DEDUPE_MS, maxBytes = 3800, now = Date.now, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout }) {
	const queued = [];
	const sent = [];
	let timer = null;
	let flushing = false;
	function pruneRecent() {
		const time = now();
		for (let i = sent.length - 1; i >= 0; i--) if (time - sent[i].at > dedupeMs) sent.splice(i, 1);
	}
	function schedule() {
		if (timer) return;
		timer = setTimeoutFn(() => {
			timer = null;
			flush();
		}, batchMs);
		if (typeof timer.unref === "function") timer.unref();
	}
	async function flush() {
		if (flushing || queued.length === 0) return;
		flushing = true;
		const items = queued.splice(0);
		try {
			const last = items.at(-1);
			const messages = [...new Set(items.map((item) => item.message ?? ""))];
			const share = Math.max(1, Math.floor((maxBytes - (messages.length - 1) * SEPARATOR_BYTES) / messages.length));
			const message = capBytes(messages.map((entry) => capBytes(entry, share)).join(SEPARATOR), maxBytes);
			const priority = items.reduce((best, item) => priorityRank(item.priority) > priorityRank(best) ? item.priority : best, items[0].priority);
			const result = await send({
				title: last.title,
				message,
				priority,
				tags: last.tags,
				markdown: items.some((item) => item.markdown),
				...last.lateTitle ? { lateTitle: last.lateTitle } : {}
			});
			if (result.ok) {
				const time = now();
				for (const item of items) sent.push({
					key: keyOf(item),
					at: time
				});
				pruneRecent();
			}
			onSent(result);
		} finally {
			flushing = false;
		}
	}
	return {
		/**
		* Queue a push. An identical push sent or queued recently is collapsed
		* (dropped) instead of queued again.
		*/
		push(item) {
			pruneRecent();
			const key = keyOf(item);
			if (sent.some((entry) => entry.key === key)) return;
			if (queued.some((entry) => keyOf(entry) === key)) return;
			queued.push(item);
			if (batchMs <= 0) flush();
			else schedule();
		},
		/** Send everything queued now (also used when batchMs is 0). */
		flush,
		/** Drop queued pushes and cancel the pending flush. */
		stop() {
			if (timer) {
				clearTimeoutFn(timer);
				timer = null;
			}
			queued.length = 0;
		}
	};
}
// src/application/reply-broker.ts
var POLL_INTERVAL_MS = 5e3;
var PENDING_TTL_MS = 6e5;
var STOP_GRACE_MS = 6e4;
function answerSummary(questions, answers) {
	return questions.map((_question, i) => answers[i]?.join(", ") || "(skipped)").join(" | ");
}
function createReplyBroker({ ntfy, reply, onToast = () => {}, now = Date.now, setIntervalFn = setInterval, clearIntervalFn = clearInterval, getSessionTitle = async () => "" }) {
	const pending = [];
	let since = null;
	let timer = null;
	let polling = false;
	let emptySince = null;
	let publishSeq = 0;
	let stopped = false;
	function pruneExpired() {
		const time = now();
		for (let i = pending.length - 1; i >= 0; i--) if (time - pending[i].trackedAt > PENDING_TTL_MS) pending.splice(i, 1);
	}
	function newestPending() {
		pruneExpired();
		let best = null;
		for (const entry of pending) {
			if (!entry.published) continue;
			if (best == null || entry.publishedSeq > best.publishedSeq) best = entry;
		}
		return best;
	}
	function removeRequest(request) {
		const index = pending.indexOf(request);
		if (index !== -1) pending.splice(index, 1);
		maybeStop();
	}
	function stopTimer() {
		if (timer) {
			clearIntervalFn(timer);
			timer = null;
		}
	}
	function maybeStop() {
		pruneExpired();
		if (pending.length > 0) {
			emptySince = null;
			return;
		}
		if (emptySince == null) emptySince = now();
		if (now() - emptySince >= STOP_GRACE_MS) {
			stopTimer();
			since = null;
			emptySince = null;
		}
	}
	async function confirm(message, sessionID) {
		if (stopped) return;
		const title = (sessionID ? await getSessionTitle(sessionID) : "") || "opencode";
		await ntfy.send({
			title,
			message,
			tags: ["speech_balloon"]
		});
	}
	/**
	* Deliver a reply to OpenCode. On failure the request stays pending (so it
	* can be retried), the phone is told, and the error is rethrown for the
	* poll loop's toast.
	*/
	async function deliver(call, request, failure) {
		try {
			await call();
		} catch (err) {
			await confirm(`${failure} (${errorMessage$1(err)}). The request is still pending; try again or answer in the TUI.`, request.sessionID);
			throw err;
		}
		removeRequest(request);
	}
	async function dispatch(message) {
		pruneExpired();
		const text = String(message.message ?? "").trim();
		const match = REPLY_TAG_PATTERN.exec(text);
		let request;
		let body = text;
		if (match) {
			request = pending.findLast((entry) => entry.tag === match[1]) ?? null;
			if (!request) {
				await confirm("No pending request matching that button (already answered, or expired).");
				return;
			}
			body = match[2].trim();
		} else {
			request = newestPending();
			if (!request) {
				await confirm("No pending request to answer (already answered, or expired).");
				return;
			}
		}
		if (request.kind === "permission") {
			const parsed = parsePermissionReply(body);
			if (!parsed) {
				await confirm("Could not read that reply. Reply \"yes\", \"always\", or \"no\".", request.sessionID);
				return;
			}
			await deliver(() => reply.permission({
				sessionID: request.sessionID,
				requestID: request.requestID,
				reply: parsed.reply,
				...parsed.message ? { message: parsed.message } : {}
			}), request, "Could not deliver the answer");
			await confirm(parsed.reply === "reject" ? `Rejected ${request.permission}.` : `Approved ${request.permission} (${parsed.reply}).`, request.sessionID);
			return;
		}
		const parsed = parseQuestionReply(body, request.questions);
		if (parsed?.reject) {
			await deliver(() => reply.rejectQuestion({
				sessionID: request.sessionID,
				formID: request.requestID
			}), request, "Could not dismiss the question");
			await confirm("Question dismissed.", request.sessionID);
			return;
		}
		if (!parsed?.answers) {
			await confirm(questionHint(request.questions), request.sessionID);
			return;
		}
		await deliver(() => reply.answerQuestion({
			sessionID: request.sessionID,
			formID: request.requestID,
			answer: answersToForm(parsed.answers, request.fields)
		}), request, "Could not deliver the answer");
		await confirm(`Answered: ${answerSummary(request.questions, parsed.answers)}`, request.sessionID);
	}
	async function pollOnce() {
		if (polling) return;
		polling = true;
		try {
			const result = await ntfy.poll({ since });
			if (stopped) return;
			if (result.ok) {
				if (result.lastId) since = result.lastId;
				for (const message of result.messages) try {
					await dispatch(message);
				} catch (err) {
					onToast(`Notify: reply failed (${errorMessage$1(err)})`, "error");
				}
			}
			maybeStop();
		} finally {
			polling = false;
		}
	}
	function startPolling() {
		if (timer) return;
		timer = setIntervalFn(() => {
			pollOnce().catch(() => {});
		}, POLL_INTERVAL_MS);
		if (typeof timer.unref === "function") timer.unref();
	}
	return {
		/**
		* Register a request. Callers register BEFORE publishing, passing
		* `{ published: false }`: the push can reach the phone (and be answered
		* by button) before the publish response returns, and the poll cursor
		* starts just before "now" so replies posted in that window are still
		* picked up.
		*/
		track(request, { published = false } = {}) {
			if (stopped) return;
			if (since == null) since = String(Math.floor(now() / 1e3) - 1);
			pending.push({
				kind: request.kind,
				requestID: request.requestID,
				sessionID: request.sessionID,
				permission: request.permission ?? "",
				questions: request.questions,
				fields: request.fields,
				tag: request.tag,
				trackedAt: now(),
				published,
				publishedSeq: published ? ++publishSeq : 0
			});
			startPolling();
		},
		markPublished(requestID) {
			const entry = pending.find((request) => request.requestID === requestID);
			if (entry && !entry.published) {
				entry.published = true;
				entry.publishedSeq = ++publishSeq;
			}
		},
		resolve(requestID) {
			if (requestID === void 0) return;
			const index = pending.findIndex((request) => request.requestID === requestID);
			if (index !== -1) pending.splice(index, 1);
			maybeStop();
		},
		clearSession(sessionID) {
			for (let i = pending.length - 1; i >= 0; i--) if (pending[i].sessionID === sessionID) pending.splice(i, 1);
			maybeStop();
		},
		stop() {
			stopped = true;
			pending.length = 0;
			stopTimer();
			since = null;
			emptySince = null;
		}
	};
}
function errorMessage$1(error) {
	if (error instanceof Error) return error.message;
	return String(error);
}
// src/application/notifier.ts
var DEBOUNCE_MS = 2e3;
var REQUEST_GRACE_MS = 1500;
var TITLE_RETRY_MS = 4e3;
var TITLE_RETRY_POLL_MS = 200;
function createNotifier(deps) {
	const { options, ntfy, sessions, reply, toast } = deps;
	const sendConfig = options.send;
	const rules = sendConfig.redact.rules;
	const now = deps.now ?? Date.now;
	const setTimeoutFn = deps.setTimeoutFn ?? setTimeout;
	const clearTimeoutFn = deps.clearTimeoutFn ?? clearTimeout;
	const wait = deps.wait ?? ((milliseconds) => new Promise((resolve) => {
		setTimeoutFn(resolve, milliseconds);
	}));
	const requestGraceMs = deps.requestGraceMs ?? REQUEST_GRACE_MS;
	const debounceMs = deps.debounceMs ?? DEBOUNCE_MS;
	const generateReplyTag = deps.generateReplyTag ?? (() => randomUUID().replace(/-/g, "").slice(0, 6));
	const maxBytes = options.maxMessageBytes;
	for (const warning of options.warnings) toast(`Notify: ${warning}`, "warning");
	if (ntfy.configured && !ntfy.available) toast(`Notify: ntfy push disabled (${ntfy.reason})`, "warning");
	if (!ntfy.available) return {
		active: false,
		async attention() {},
		busy() {},
		settle() {},
		dispose() {}
	};
	async function sessionInfoFor(sessionID, location) {
		try {
			const info = await sessions.info(sessionID);
			return {
				title: info.title || "",
				directory: info.directory || (info.found ? location?.directory : "") || ""
			};
		} catch {
			return {
				title: "",
				directory: ""
			};
		}
	}
	function titleFrom(sessionInfo) {
		return resolveNotificationTitle(sendConfig.title, {
			sessionTitle: sessionInfo.title || "",
			directory: sessionInfo.directory || ""
		});
	}
	async function pushTitle(sessionID, location) {
		return titleFrom(await sessionInfoFor(sessionID, location));
	}
	async function settledTitle(sessionID, location) {
		const deadline = now() + TITLE_RETRY_MS;
		for (;;) {
			const info = await sessionInfoFor(sessionID, location);
			if (info.title) return applyRedact(titleFrom(info), rules);
			if (now() >= deadline) return "";
			await wait(TITLE_RETRY_POLL_MS);
		}
	}
	const repliesEnabled = sendConfig.btns.question || sendConfig.btns.permission;
	let broker = null;
	if (repliesEnabled && reply) broker = createReplyBroker({
		ntfy,
		reply,
		getSessionTitle: (sessionID) => pushTitle(sessionID),
		onToast: toast,
		...deps.now ? { now: deps.now } : {},
		...deps.setIntervalFn ? { setIntervalFn: deps.setIntervalFn } : {},
		...deps.clearIntervalFn ? { clearIntervalFn: deps.clearIntervalFn } : {}
	});
	const pushes = (deps.createCoalescer ?? createPushCoalescer)({
		send: async (item) => {
			let push = item;
			if (item.lateTitle) {
				const title = await settledTitle(item.lateTitle.sessionID, item.lateTitle.location);
				if (title) push = {
					...item,
					title
				};
			}
			return ntfy.send(push);
		},
		maxBytes,
		onSent: (result) => {
			if (!result.ok && !result.skipped) toast(`Notify: ntfy push failed (${result.error})`, "error");
		},
		...deps.now ? { now: deps.now } : {},
		...deps.setTimeoutFn ? { setTimeoutFn: deps.setTimeoutFn } : {},
		...deps.clearTimeoutFn ? { clearTimeoutFn: deps.clearTimeoutFn } : {}
	});
	let lastNotifyTime = 0;
	const busyEpochs = /* @__PURE__ */ new Map();
	const busySessions = /* @__PURE__ */ new Set();
	const pendingRequests = /* @__PURE__ */ new Map();
	let disposed = false;
	function epochOf(sessionID) {
		return busyEpochs.get(sessionID) ?? 0;
	}
	function cancelPendingRequest(requestID) {
		if (requestID === void 0) return;
		const pending = pendingRequests.get(requestID);
		if (!pending) return;
		clearTimeoutFn(pending.timer);
		pendingRequests.delete(requestID);
	}
	function cancelPendingRequests(sessionID) {
		for (const [requestID, pending] of pendingRequests) if (pending.sessionID === sessionID) cancelPendingRequest(requestID);
	}
	async function sendNtfyNotification(event, stale, sessionInfo) {
		const sessionID = event.sessionID;
		const meta = ATTENTION_META[event.kind];
		const texts = sendConfig.texts;
		const btns = sendConfig.btns;
		let title = titleFrom(sessionInfo);
		const lateTitle = titleUsesSession(sendConfig.title) && !sessionInfo.title && title === "opencode" ? {
			sessionID,
			location: event.location
		} : null;
		const answerable = broker !== null && (event.kind === "permission" && btns.permission || event.kind === "question" && btns.question);
		const replyTag = answerable ? generateReplyTag() : null;
		const agentText = event.kind === "permission" && texts.permission === "{full}" || event.kind === "question" && texts.question === "{full}" || event.kind === "idle" && texts.idle === "{full}" ? await sessions.lastAgentText(sessionID) || "" : "";
		let full;
		let spec = texts.fail;
		let actions = null;
		if (event.kind === "permission") {
			spec = texts.permission;
			full = formatPermissionMessage(event.request, agentText, {
				maxBytes,
				hint: btns.permission
			});
			if (answerable) actions = permissionActionsFor(event.request, replyTag);
		} else if (event.kind === "question") {
			spec = texts.question;
			full = formatQuestionMessage(event.request.questions, agentText, {
				maxBytes,
				hint: btns.question
			});
			if (answerable) actions = questionActionsFor(event.request.questions, replyTag);
		} else if (event.kind === "idle") {
			spec = texts.idle;
			full = formatIdleMessage(agentText, maxBytes);
		} else {
			const message = errorMessage$3(event.error);
			full = message ? `Session failed: ${message}` : "Session failed";
		}
		let message = resolveText(spec, full);
		const markdown = spec === "{full}" && message !== "";
		title = applyRedact(title, rules);
		message = applyRedact(message, rules);
		if (actions) actions = actions.map((action) => ({
			...action,
			label: applyRedact(action.label, rules)
		}));
		message = capBytes(message, maxBytes);
		if (!title && !message) return null;
		const priority = options.priority || meta.priority;
		if (stale()) return null;
		if (!answerable) {
			pushes.push({
				title,
				message,
				priority,
				tags: meta.tags,
				markdown,
				...lateTitle ? { lateTitle } : {}
			});
			return null;
		}
		const answerableEvent = event.kind === "permission" || event.kind === "question" ? event : null;
		if (!answerableEvent || !broker || !replyTag) return null;
		const request = {
			kind: answerableEvent.kind === "permission" ? "permission" : "question",
			requestID: answerableEvent.request.id,
			sessionID,
			permission: answerableEvent.kind === "permission" ? answerableEvent.request.permission : void 0,
			questions: answerableEvent.kind === "question" ? answerableEvent.request.questions : [],
			fields: answerableEvent.kind === "question" ? answerableEvent.request.fields : [],
			tag: replyTag
		};
		broker.track(request, { published: false });
		const result = await ntfy.send({
			title,
			message,
			priority,
			tags: meta.tags,
			markdown,
			...actions ? { actions } : {},
			...options.click && ntfy.replyUrl ? { click: ntfy.replyUrl } : {}
		});
		if (!result.ok && !result.skipped) {
			broker.resolve(request.requestID);
			toast(`Notify: ntfy push failed (${result.error})`, "error");
			return null;
		}
		broker.markPublished(request.requestID);
		return { requestID: request.requestID };
	}
	async function handleAttention(event) {
		const sessionID = event.sessionID;
		if (event.kind === "fail") {
			busyEpochs.set(sessionID, epochOf(sessionID) + 1);
			busySessions.delete(sessionID);
		}
		const epoch = epochOf(sessionID);
		if (event.kind === "idle") {
			if (!busySessions.has(sessionID)) return;
			busySessions.delete(sessionID);
			if (sessions.isSubagent(sessionID)) return;
			if (sessions.hasRunningChild(sessionID)) return;
		}
		const time = now();
		if (time - lastNotifyTime < debounceMs) return;
		lastNotifyTime = time;
		const eventsAllowed = sendConfig.events[event.kind] === true;
		const sessionInfo = eventsAllowed ? await sessionInfoFor(sessionID, event.location) : null;
		const pushAllowed = eventsAllowed && allowProject(sendConfig.projects, sessionInfo?.directory);
		if (disposed || epoch !== epochOf(sessionID)) return;
		if (!pushAllowed || !sessionInfo) return;
		const pushed = await sendNtfyNotification(event, () => disposed || epoch !== epochOf(sessionID) || !pushAllowed, sessionInfo);
		if (pushed && (disposed || epoch !== epochOf(sessionID))) broker?.resolve(pushed.requestID);
	}
	async function signal(event) {
		if (deps.ownsSession?.(event.sessionID) === false) return;
		try {
			await handleAttention(event);
		} catch (err) {
			toast(`Notify error: ${errorMessage$3(err)}`, "error");
		}
	}
	return {
		active: true,
		async attention(event) {
			const requestID = event.kind === "permission" || event.kind === "question" ? event.request.id : void 0;
			if (requestID === void 0) {
				cancelPendingRequests(event.sessionID);
				await signal(event);
				return;
			}
			if (requestGraceMs <= 0) {
				await signal(event);
				return;
			}
			cancelPendingRequest(requestID);
			const timer = setTimeoutFn(() => {
				pendingRequests.delete(requestID);
				if (!disposed) signal(event);
			}, requestGraceMs);
			if (typeof timer.unref === "function") timer.unref();
			pendingRequests.set(requestID, {
				timer,
				sessionID: event.sessionID
			});
		},
		busy(sessionID) {
			if (sessions.isSubagent(sessionID)) return;
			busyEpochs.set(sessionID, epochOf(sessionID) + 1);
			busySessions.add(sessionID);
			broker?.clearSession(sessionID);
		},
		settle(requestID) {
			cancelPendingRequest(requestID);
			broker?.resolve(requestID);
		},
		dispose() {
			disposed = true;
			for (const { timer } of pendingRequests.values()) clearTimeoutFn(timer);
			pendingRequests.clear();
			pushes.stop();
			broker?.stop();
		}
	};
}
function permissionActionsFor(request, tag) {
	return tag ? permissionActions(request, tag) : null;
}
function questionActionsFor(questions, tag) {
	return tag ? questionActions(questions, tag) : null;
}
// src/adapters/infrastructure/config.ts
var DEFAULT_SERVER$1 = "https://ntfy.sh";
function isSet(value) {
	return value !== void 0 && value !== null;
}
function globalConfigDir(deps) {
	const env = deps.env ?? process.env;
	if (deps.configDir) return deps.configDir;
	if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, "opencode");
	return join(deps.home ?? homedir(), ".config", "opencode");
}
/**
* Resolve a configured file path the same way OpenCode's `{file:...}`
* substitution does: `~/` against home, absolute as-is, relative against
* the global OpenCode config directory.
*/
function resolveConfigPath(path, deps) {
	const home = deps.home ?? homedir();
	if (path === "~") return home;
	if (path.startsWith("~/")) return join(home, path.slice(2));
	if (isAbsolute(path)) return path;
	return join(globalConfigDir(deps), path);
}
/**
* Resolve a `name` / `nameFile` / `nameEnv` triple. Returns `{ value }` when
* set, `{ error }` when configured but unusable, `{}` when not configured.
*/
function resolveSource(raw, name, label, deps) {
	const env = deps.env ?? process.env;
	if (isSet(raw[name])) return { value: String(raw[name]) };
	const fileKey = `${name}File`;
	if (isSet(raw[fileKey])) {
		const configured = String(raw[fileKey]);
		const path = resolveConfigPath(configured, deps);
		try {
			const text = (deps.readFile ?? ((file) => readFileSync(file, "utf8")))(path).trim();
			if (!text) return { error: `ntfy ${label} file ${configured} is empty` };
			return { value: text };
		} catch (err) {
			return { error: `cannot read ntfy ${label} file ${configured} (${errorCode(err)})` };
		}
	}
	const envKey = `${name}Env`;
	if (isSet(raw[envKey])) {
		const variable = String(raw[envKey]);
		const text = env[variable];
		if (text == null || text.trim() === "") return { error: `environment variable ${variable} (ntfy ${label}) is not set` };
		return { value: text.trim() };
	}
	return {};
}
/**
* `user:password` for HTTP Basic auth, from `basicAuth` (inline),
* `basicAuthFile` (path) or `basicAuthEnv` (environment variable name).
*/
function resolveBasicAuth(raw, deps) {
	const env = deps.env ?? process.env;
	let value;
	if (raw.basicAuth) value = String(raw.basicAuth);
	else if (raw.basicAuthFile) {
		const configured = String(raw.basicAuthFile);
		try {
			value = (deps.readFile ?? ((file) => readFileSync(file, "utf8")))(resolveConfigPath(configured, deps));
		} catch (err) {
			return { error: `cannot read ntfy basic auth file ${configured} (${errorCode(err)})` };
		}
	} else if (raw.basicAuthEnv) {
		const variable = String(raw.basicAuthEnv);
		value = env[variable];
		if (!value) return { error: `environment variable ${variable} (ntfy login) is not set` };
	} else return {};
	const text = String(value).trim();
	if (!text) return { error: "ntfy basic auth is empty" };
	if (!text.includes(":")) return { error: "ntfy basic auth must be user:password" };
	return { authorization: `Basic ${Buffer.from(text, "utf8").toString("base64")}` };
}
function normalizePriority(value) {
	if (typeof value === "number" || typeof value === "string") return value;
}
/**
* Resolve the whole `options.ntfy` block.
*
* Returns the normalized config plus `warnings` (non-fatal, reported once at
* startup) and `error` (fatal: ntfy is disabled with that reason).
*/
function resolveNtfyOptions(raw = {}, deps = {}) {
	const env = deps.env ?? process.env;
	const input = isRecord(raw) ? raw : {};
	const { send, warnings } = resolveSend(input.send);
	const options = {
		configured: false,
		error: null,
		server: DEFAULT_SERVER$1,
		topic: "",
		authorization: null,
		actionsAuthorization: null,
		maxMessageBytes: normalizeMaxBytes(input.maxMessageBytes),
		priority: normalizePriority(input.priority),
		click: input.click !== false,
		send,
		warnings
	};
	const topicConfigured = isSet(input.topic) || isSet(input.topicFile) || isSet(input.topicEnv);
	options.configured = topicConfigured;
	if (!topicConfigured) return options;
	const tokenEnv = isSet(input.tokenEnv) ? String(input.tokenEnv) : void 0;
	if (tokenEnv !== void 0 && !env[tokenEnv]) options.error = `environment variable ${tokenEnv} (ntfy token) is not set`;
	const topic = resolveSource(input, "topic", "topic", deps);
	if (topic.error) options.error = options.error ?? topic.error;
	else {
		const value = String(topic.value ?? "").trim();
		if (!value) options.error = options.error ?? "ntfy topic is empty";
		else options.topic = value;
	}
	const server = resolveSource(input, "server", "server", deps);
	if (server.error) options.error = options.error ?? server.error;
	else {
		const value = String(server.value ?? "").trim();
		if (value) options.server = value.replace(/\/+$/, "");
	}
	const basic = resolveBasicAuth(input, deps);
	if (basic.error) options.error = options.error ?? basic.error;
	else if (basic.authorization) options.authorization = basic.authorization;
	else if (tokenEnv && env[tokenEnv]) options.authorization = `Bearer ${env[tokenEnv]}`;
	if (isSet(input.actionsTokenEnv)) {
		const variable = String(input.actionsTokenEnv);
		const token = env[variable];
		if (!token) options.error = options.error ?? `environment variable ${variable} (ntfy actions token) is not set`;
		else options.actionsAuthorization = `Bearer ${token}`;
	}
	if (!options.actionsAuthorization) options.actionsAuthorization = options.authorization;
	return options;
}
function errorCode(error) {
	if (typeof error === "object" && error !== null && "code" in error) return String(error.code || "error");
	if (error instanceof Error) return error.message;
	return String(error);
}
// src/adapters/infrastructure/ntfy.ts
var DEFAULT_SERVER = "https://ntfy.sh";
var PROBE_TIMEOUT_MS = 3e3;
var SEND_TIMEOUT_MS = 5e3;
var POLL_TIMEOUT_MS = 1e4;
var TOPIC_PATTERN = /^[-_A-Za-z0-9]{1,64}$/;
/**
* HTTP header values must be ASCII; Bun's fetch (and some other clients)
* reject values containing e.g. arrows, emoji, or non-Latin scripts, which
* session titles regularly do. ntfy understands RFC 2047 encoded words
* (=?UTF-8?B?...?=), so use them for anything beyond ASCII.
*/
function encodeHeaderValue(value) {
	const text = String(value);
	if (!/\P{ASCII}/u.test(text)) return text;
	return `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}
function quoteActionValue(value) {
	const text = String(value).replace(/"/g, "");
	return /[,;]/.test(text) ? `"${text}"` : text;
}
/**
* Fetch with a timeout that covers the whole request: headers AND body. A
* plain `fetch()` only resolves once headers arrive; clearing the timer
* then would let a server that stalls mid-body hang the caller forever.
*/
async function fetchWithTimeout(url, options, timeoutMs, fetchImpl, read = async (response) => response) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	if (typeof timer.unref === "function") timer.unref();
	const aborted = new Promise((_, reject) => {
		controller.signal.addEventListener("abort", () => reject(/* @__PURE__ */ new Error("request timed out")));
	});
	try {
		const work = (async () => {
			return await read(await fetchImpl(url, {
				...options,
				signal: controller.signal
			}));
		})();
		return await Promise.race([work, aborted]);
	} finally {
		clearTimeout(timer);
	}
}
/**
* Read and discard a response body, then return the response. Draining must
* happen inside the timeout window, or a server that stalls mid-body is left
* holding the connection open past the deadline instead of being aborted.
*/
async function drainBody(response) {
	try {
		await response.text();
	} catch {}
	return response;
}
async function createNtfy({ config, replyTopic, fetchImpl = fetch }) {
	if (!config.configured) return {
		available: false,
		configured: false,
		reason: "no topic configured",
		send: async () => ({
			ok: true,
			skipped: true
		}),
		poll: async () => ({
			ok: true,
			skipped: true,
			messages: []
		})
	};
	const unavailable = (reason) => ({
		available: false,
		configured: true,
		reason,
		send: async () => ({
			ok: true,
			skipped: true
		}),
		poll: async () => ({
			ok: true,
			skipped: true,
			messages: []
		})
	});
	if (config.error) return unavailable(config.error);
	const server = String(config.server || DEFAULT_SERVER).replace(/\/+$/, "");
	const topic = String(config.topic);
	const authorization = config.authorization || null;
	const actionsAuthorization = config.actionsAuthorization || authorization;
	const maxMessageBytes = normalizeMaxMessageBytes(config.maxMessageBytes);
	if (!/^https?:\/\/.+/.test(server)) return unavailable(`invalid ntfy server URL: ${config.server}`);
	if (!TOPIC_PATTERN.test(topic)) return unavailable(`invalid ntfy topic name: ${topic}`);
	const replyTarget = replyTopic != null && TOPIC_PATTERN.test(String(replyTopic)) ? String(replyTopic) : `${topic.slice(0, 55)}-${randomUUID().replace(/-/g, "").slice(0, 8)}`;
	try {
		const headers = {};
		if (authorization) headers.Authorization = authorization;
		const response = await fetchWithTimeout(`${server}/v1/health`, { headers }, PROBE_TIMEOUT_MS, fetchImpl, drainBody);
		if (response.status === 401 || response.status === 403) return unavailable(`ntfy server rejected credentials (HTTP ${response.status})`);
	} catch (err) {
		return unavailable(`ntfy server unreachable (${errorMessage(err)})`);
	}
	/**
	* Serialize action buttons for the Actions header: up to three actions
	* separated by ";", their parameters by ",".
	*/
	function buildActionsHeader(actions) {
		return actions.map((action) => {
			const parts = [
				"http",
				quoteActionValue(action.label),
				`${server}/${replyTarget}`,
				`body=${quoteActionValue(action.body)}`,
				"clear=true"
			];
			if (actionsAuthorization) parts.push(`headers.Authorization=${actionsAuthorization}`);
			return parts.join(", ");
		}).join("; ");
	}
	async function send({ title, message, priority, tags, markdown, actions, click }) {
		const headers = {};
		const body = String(message ?? "").trim() === "" ? "​" : message;
		if (title) headers.Title = encodeHeaderValue(title);
		if (priority) headers.Priority = String(priority);
		if (tags?.length) headers.Tags = tags.join(",");
		if (markdown) headers.Markdown = "yes";
		if (actions?.length) headers.Actions = encodeHeaderValue(buildActionsHeader(actions));
		if (click) headers.Click = encodeHeaderValue(click);
		if (authorization) headers.Authorization = authorization;
		try {
			return await fetchWithTimeout(`${server}/${topic}`, {
				method: "POST",
				headers,
				body: capBytes(body ?? "", maxMessageBytes)
			}, SEND_TIMEOUT_MS, fetchImpl, async (response) => {
				if (!response.ok) return {
					ok: false,
					error: `HTTP ${response.status}`
				};
				await drainBody(response);
				return { ok: true };
			});
		} catch (err) {
			return {
				ok: false,
				error: errorMessage(err)
			};
		}
	}
	/**
	* Fetch messages published to the reply topic after `since` (a message id
	* or a unix timestamp) and return them in publish order.
	*/
	async function poll({ since } = {}) {
		const headers = {};
		if (authorization) headers.Authorization = authorization;
		const query = since != null ? `?poll=1&since=${encodeURIComponent(String(since))}` : "?poll=1";
		try {
			return await fetchWithTimeout(`${server}/${replyTarget}/json${query}`, { headers }, POLL_TIMEOUT_MS, fetchImpl, async (response) => {
				if (!response.ok) return {
					ok: false,
					error: `HTTP ${response.status}`,
					messages: []
				};
				const messages = [];
				let lastId = null;
				for (const line of (await response.text()).split("\n")) {
					if (!line.trim()) continue;
					let event;
					try {
						event = JSON.parse(line);
					} catch {
						continue;
					}
					if (event.id) lastId = event.id;
					if (event.event === "message") messages.push(event);
				}
				return {
					ok: true,
					messages,
					lastId
				};
			});
		} catch (err) {
			return {
				ok: false,
				error: errorMessage(err),
				messages: []
			};
		}
	}
	return {
		available: true,
		configured: true,
		reason: null,
		/** Web view of the reply topic (used as the notification Click URL). */
		replyUrl: `${server}/${replyTarget}`,
		send,
		poll
	};
}
function errorMessage(error) {
	if (error instanceof Error) return error.message;
	return String(error);
}
// src/adapters/opencode/events.ts
/** Map a V2 form into the request shape the formatters and parsers expect. */
function toQuestionRequest(form) {
	const fields = form.fields ?? [];
	const questions = fields.map((field) => ({
		question: field.description ?? field.title ?? field.key,
		header: field.title ?? field.key,
		options: (field.options ?? []).map((option) => ({
			label: option.label,
			description: option.description ?? ""
		})),
		multiple: field.type === "multiselect",
		custom: field.custom !== false
	}));
	const shapes = fields.map((field) => ({
		key: field.key,
		type: field.type,
		options: (field.options ?? []).map((option) => ({
			label: option.label,
			value: option.value
		}))
	}));
	return {
		sessionID: form.sessionID,
		id: form.id,
		questions,
		fields: shapes
	};
}
/** Map a V2 permission request onto the V1 names the push builders use. */
function toPermissionRequest(data) {
	return {
		sessionID: data.sessionID,
		id: data.id,
		permission: data.action,
		patterns: data.resources ?? [],
		always: data.save ?? []
	};
}
// src/application/ownership.ts
var PUBLISH_INTERVAL_MS = 1e3;
function processAlive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error?.code === "EPERM";
	}
}
function byId(a, b) {
	return a.localeCompare(b, void 0, { numeric: true });
}
function createOwnership({ root, current, store, id = String(process.pid), isAlive = (key) => processAlive(Number(key)), setIntervalFn = setInterval, clearIntervalFn = clearInterval, intervalMs = PUBLISH_INTERVAL_MS }) {
	const [state, update] = store;
	let published;
	let disposed = false;
	function live(key) {
		return key === id || isAlive(key);
	}
	function prune(draft) {
		draft.instances ??= {};
		draft.viewers ??= {};
		for (const key of Object.keys(draft.instances)) if (!live(key)) delete draft.instances[key];
		for (const [session, viewer] of Object.entries(draft.viewers)) if (!draft.instances[viewer] && viewer !== id) delete draft.viewers[session];
	}
	function publish() {
		if (disposed) return;
		const session = current() ?? null;
		if (session === published) return;
		published = session;
		update((draft) => {
			prune(draft);
			draft.instances[id] = { session };
			if (session) draft.viewers[session] = id;
		}).catch(() => {
			if (published === session) published = void 0;
		});
	}
	function owns(sessionID, { claim = true } = {}) {
		const target = root(sessionID);
		if (current() === target) return true;
		const instances = state.instances ?? {};
		const alive = Object.keys(instances).filter(live);
		if (alive.some((key) => key !== id && instances[key]?.session === target)) return false;
		const viewer = state.viewers?.[target];
		if (viewer !== void 0 && live(viewer)) return viewer === id;
		if (!claim) return false;
		const [leader] = [.../* @__PURE__ */ new Set([...alive, id])].sort(byId);
		return leader === id;
	}
	publish();
	const timer = setIntervalFn(publish, intervalMs);
	if (typeof timer.unref === "function") timer.unref();
	function dispose() {
		disposed = true;
		clearIntervalFn(timer);
		return update((draft) => {
			prune(draft);
			delete draft.instances[id];
			for (const [session, viewer] of Object.entries(draft.viewers)) if (viewer === id) delete draft.viewers[session];
		}).catch(() => {});
	}
	return {
		owns,
		publish,
		dispose
	};
}
// src/adapters/opencode/ownership.ts
function displayedSession(context) {
	const route = context.ui?.router?.current?.();
	if (route?.type !== "session" || !route.sessionID) return void 0;
	return context.data.session.root(route.sessionID);
}
function createInstanceOwnership(context) {
	if (typeof context.storage?.store !== "function") return null;
	return createOwnership({
		root: (sessionID) => context.data.session.root(sessionID),
		current: () => displayedSession(context),
		store: context.storage.store("instances", { initial: {
			instances: {},
			viewers: {}
		} })
	});
}
// src/adapters/opencode/replies.ts
function createReplyPort(context) {
	return {
		permission: (input) => context.client.permission.reply({
			sessionID: input.sessionID,
			requestID: input.requestID,
			decision: input.reply,
			...input.message ? { message: input.message } : {}
		}),
		answerQuestion: (input) => context.client.session.form.reply({
			sessionID: input.sessionID,
			formID: input.formID,
			answer: input.answer
		}),
		rejectQuestion: (input) => context.client.session.form.cancel({
			sessionID: input.sessionID,
			formID: input.formID
		})
	};
}
// src/adapters/opencode/session.ts
/**
* The given session's title and project directory. The TUI store is
* populated asynchronously: a session that just started (and whose title is
* generated moments after creation) may be missing or title-less locally
* while the server already knows it. `session.sync` pulls the current record
* from the server into the store.
*/
async function readSessionInfo(context, sessionID) {
	const read = () => {
		const session = context.data.session.get(sessionID);
		return {
			title: session?.title || "",
			directory: session?.location?.directory || "",
			found: session !== void 0
		};
	};
	let local = read();
	if (!local.title) {
		try {
			await context.data.session.sync(sessionID);
		} catch {}
		local = read();
	}
	if (local.title && local.directory) return local;
	try {
		const info = await context.client.session.get({ sessionID });
		if (info?.id || info?.title) return {
			title: info.title || local.title,
			directory: info.location?.directory || local.directory,
			found: true
		};
	} catch {}
	return local;
}
function newestAssistantText(messages) {
	let best = null;
	for (const message of messages) {
		if (message.type !== "assistant") continue;
		const text = message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n\n").trim();
		const created = message.time?.created ?? 0;
		if (text && (!best || created >= best.created)) best = {
			text,
			created
		};
	}
	return best?.text ?? "";
}
function createSessionPort(context) {
	return {
		info: (sessionID) => readSessionInfo(context, sessionID),
		async lastAgentText(sessionID) {
			await context.data.session.message.sync(sessionID).catch(() => {});
			return newestAssistantText(context.data.session.message.list(sessionID) ?? []);
		},
		isSubagent: (sessionID) => context.data.session.get(sessionID)?.parentID !== void 0,
		hasRunningChild: (sessionID) => context.data.session.family(sessionID).some((child) => child !== sessionID && context.data.session.get(child)?.parentID === sessionID && context.data.session.status(child) === "running")
	};
}
// src/adapters/opencode/plugin.ts
function randomSuffix(length) {
	return randomUUID().replace(/-/g, "").slice(0, length);
}
var plugin_default = Plugin.define({
	id: "opencode-secure-ntfy",
	async setup(context) {
		const toast = (message, variant = "info") => context.ui.toast.show({
			message,
			variant,
			duration: 4e3
		});
		const options = resolveNtfyOptions(context.options?.ntfy);
		const ntfy = await createNtfy({
			config: options,
			replyTopic: options.topic ? `${options.topic}-${randomSuffix(8)}` : void 0
		});
		const sessions = createSessionPort(context);
		const ownership = createInstanceOwnership(context);
		const notifier = createNotifier({
			options,
			ntfy,
			sessions,
			reply: createReplyPort(context),
			toast,
			ownsSession: (sessionID) => ownership?.owns(sessionID)
		});
		if (!notifier.active) return () => {
			ownership?.dispose();
		};
		const unsubscribers = [];
		unsubscribers.push(context.data.on("session.execution.started", (event) => notifier.busy(event.data.sessionID)), context.data.on("session.status", (event) => {
			if (event.data.status.type === "busy") notifier.busy(event.data.sessionID);
		}), context.data.on("permission.replied", (event) => notifier.settle(event.data.requestID)), context.data.on("form.replied", (event) => notifier.settle(event.data.id)), context.data.on("form.cancelled", (event) => notifier.settle(event.data.id)));
		const attention = (event) => {
			notifier.attention(event);
		};
		unsubscribers.push(context.data.on("session.execution.succeeded", (event) => attention({
			kind: "idle",
			sessionID: event.data.sessionID,
			location: event.location
		})), context.data.on("session.execution.interrupted", (event) => attention({
			kind: "idle",
			sessionID: event.data.sessionID,
			location: event.location
		})), context.data.on("session.execution.failed", (event) => attention({
			kind: "fail",
			sessionID: event.data.sessionID,
			location: event.location,
			error: errorMessage$3(event.data.error)
		})), context.data.on("permission.asked", (event) => attention({
			kind: "permission",
			sessionID: event.data.sessionID,
			location: event.location,
			request: toPermissionRequest(event.data)
		})), context.data.on("form.created", (event) => attention({
			kind: "question",
			sessionID: event.data.form.sessionID,
			location: event.location,
			request: toQuestionRequest(event.data.form)
		})));
		return () => {
			for (const unsubscribe of unsubscribers) unsubscribe();
			notifier.dispose();
			ownership?.dispose();
		};
	}
});
export { plugin_default as default };

//# sourceMappingURL=tui.js.map