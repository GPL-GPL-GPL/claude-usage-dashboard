// Central catalog of tooltip copy. Plain English. No jargon.
// `short` — one sentence, shown on hover over any label.
// `body`  — a couple more sentences for non-obvious fields.

export interface Tip {
  short: string
  body?: string
}

export const TIPS: Record<string, Tip> = {
  // ---- Volume ---------------------------------------------------------------
  cost_total: {
    short: "How much you've spent on Claude Code so far, in dollars.",
    body:
      "Every response Claude sends you costs a little money, priced using Anthropic's rates for the model that replied. This adds up every one of those charges across every session and project."
  },
  tokens_total: {
    short:
      "Every chunk of text Claude processed — your messages, its replies, and the conversation context it re-reads each turn.",
    body:
      "Tokens are Claude's unit for text (very roughly 1 token ≈ 1 short word). 'Fresh' is new stuff: what you typed plus what Claude wrote back. 'Rehydrated' is older conversation context that Claude had to re-read every turn to remember where you were. Long sessions rack up huge rehydrated counts."
  },
  sessions: {
    short: 'How many separate Claude Code sessions you started. Every new chat is one session.'
  },
  projects: {
    short: "How many different folders you've used Claude Code in.",
    body:
      "The hint below shows how concentrated your usage is — what share of your total spending went to your single biggest project. High = most of your money goes to one project. Low = spread more evenly."
  },
  total_time: {
    short: "How long Claude Code has been open across all your sessions, added up.",
    body:
      "Measured from the first message to the last message in each session. If you left the terminal open overnight without typing, those hours still count — the dashboard can only see when messages happened, not whether you were at the keyboard. Think of it as 'time with Claude Code open,' not 'time actively working.'"
  },
  avg_session_length: {
    short: 'On average, how long one session lasts from its first message to its last.',
    body:
      'Short average + lots of sessions = many quick hits. Long average + few sessions = deep marathon work. Like Total time, this includes idle gaps.'
  },

  // ---- Efficiency -----------------------------------------------------------
  cost_per_prompt: {
    short: 'What one of your messages costs on average.',
    body:
      'Your total spending divided by how many things you typed. If this number climbs over time, your conversations are probably getting longer — more context for Claude to re-read each turn means each turn costs more.'
  },
  cost_per_output_ktoken: {
    short: "How much it costs for every 1,000 words Claude writes back, on average.",
    body:
      "This is the truest 'cost of useful output' number. It divides everything you paid (input, cache writes, cache reads) by the actual text Claude generated back. Low = most of your money went to writing answers. High = most went to reading context."
  },
  cache_hit_rate: {
    short:
      'What percent of input Claude reused from its cache instead of reading from scratch. Higher = cheaper.',
    body:
      "Claude keeps recent conversation context in a cache so it doesn't have to re-pay full price every turn. Above 85% is great. Below that usually means short or scattered sessions where the cache can't help much."
  },
  cache_roi: {
    short: 'How many times each piece of cached content gets re-used on average. Higher = better.',
    body:
      'Saving something to the cache costs a small upfront premium; re-reading it is much cheaper. If the ratio is 10×, every cached piece got re-read 10 times on average — great. Below 1× means you paid the premium but didn\'t re-read enough to get it back.'
  },
  prompts_per_session: {
    short: 'On average, how many messages you send per session.',
    body:
      "High = long multi-turn chats. Low = many quick one-off questions. The hint below shows how many replies Claude makes per message you send — usually more than 1 because it runs tools."
  },
  fresh_work_share: {
    short: 'What percent of tokens are actually new work vs. reused context.',
    body:
      "'Fresh' = what you typed + what Claude wrote back. The rest is cached context being re-read. In long sessions this gets small (5–20%) because the cache dominates. Not inherently good or bad — just shows whether you're doing new work or lots of back-and-forth on existing context."
  },

  // ---- Trend ---------------------------------------------------------------
  wow_cost: {
    short: 'Dollars spent in the last 7 days vs. the 7 days before that.'
  },
  wow_prompts: {
    short: 'Messages you sent in the last 7 days vs. the week before.'
  },
  wow_cost_per_prompt: {
    short: 'Is each message getting more or less expensive lately?',
    body:
      "Cost-per-message this week vs. last week. A rise usually means your conversations are getting longer — Claude has more context to re-read each turn, so each message costs more."
  },
  wow_cache_roi: {
    short: "Is Claude's cache paying off better this week vs. last week?",
    body:
      "Rising = you're getting more use out of each cached chunk. Falling = you're doing more short, scattered work where the cache doesn't pay off as much."
  },

  // ---- Economics -----------------------------------------------------------
  econ_output_cost: {
    short: "What you paid for Claude's replies — the text it actually wrote back to you.",
    body:
      "Output is the priciest kind of token — a few times the cost of input. If this is the biggest slice, Claude spent most of your money actually answering you, which is usually what you want."
  },
  econ_input_cost: {
    short: "What you paid for the fresh parts of your prompts — the bits that weren't reused from cache.",
    body:
      "This is the 'new' context you sent each turn: your messages, file contents, tool results. A large slice here with a small cache-read slice usually means short or one-off sessions that didn't benefit from caching."
  },
  econ_cache_write_cost: {
    short:
      "The upfront cost of saving context into Claude's cache so it can be re-read cheaply later.",
    body:
      "Writing to the cache costs a little more than normal input. It only pays off if the cached content gets re-read later — see Cache ROI for whether it actually did."
  },
  econ_cache_read_cost: {
    short:
      "The cheap rehydration price — Claude re-reading stuff from its cache instead of from scratch.",
    body:
      "Cache reads cost about a tenth of normal input. This is how long sessions stay affordable. A big cache-read slice in a long session is healthy — it means the cache is earning its keep."
  },
  econ_cache_roi_trend: {
    short: "Cache payoff over time, smoothed over 7 days. Rising = cache is working harder for you."
  },
  econ_cost_per_prompt_trend: {
    short: "Cost per message over time, smoothed over 7 days. Rising = conversations getting pricier."
  },
  econ_cost_by_model: {
    short: 'How your dollars split up across the different Claude models.'
  },

  // ---- Activity ------------------------------------------------------------
  activity_hour: {
    short: 'When in the day do you spend the most on Claude?',
    body:
      "Every Claude response gets sorted into the hour of day it happened, in your computer's local timezone. 0 = midnight, 23 = 11pm."
  },
  activity_weekday: {
    short: 'Which day of the week do you spend the most on Claude?',
    body:
      'Every Claude response sorted by weekday. Weekday peaks usually mean work usage; weekend peaks tend to be side projects or marathons.'
  },

  // ---- Daily cost ----------------------------------------------------------
  daily_cost: {
    short:
      'Your spending per day. Bars = each day; line = 7-day moving average that smooths out spiky days.'
  },

  // ---- Hot spots -----------------------------------------------------------
  hotspots: {
    short:
      'The specific items behind the averages — your single most expensive day, session, prompt, and so on.'
  },

  // ---- Shared column labels ------------------------------------------------
  col_project: { short: 'The folder where these sessions were run.' },
  col_model: { short: 'The exact Claude model name.' },
  col_rate: {
    short: 'How much this model charges per 1 million tokens for input, output, and cache reads.',
    body:
      "These are Anthropic's list prices. Cache writes are slightly more than input (small premium to save context); cache reads are much cheaper. The dashboard applies these rates on every response to compute your total."
  },
  col_cost: { short: 'Total dollars for this row.' },
  col_share: { short: "What fraction of the table's total this row is." },
  col_sessions: { short: 'Number of separate Claude Code sessions in this row.' },
  col_messages: {
    short:
      'Number of replies from Claude. One message you send can trigger multiple replies when Claude runs tools.'
  },
  col_prompts: { short: 'Number of things you typed. One prompt = one of your messages.' },
  col_tokens: {
    short: 'Every chunk of text, added up: what you sent + what Claude sent + everything cached.'
  },
  col_cost_per_prompt: {
    short: 'What one of your messages costs on this row, on average.'
  },
  col_cost_per_1k_out: {
    short: 'How much Claude charges, on average, to write you about 1,000 words of response.',
    body:
      'Takes all the money spent on this row and divides by the actual text Claude wrote back. Low = most of your spending turned into answers. High = most went to reading context instead.'
  },
  col_time: {
    short: 'How long the sessions in this row lasted, added up. Includes idle time.',
    body:
      "Sum of each session's duration — first message to last. Leaving a session open overnight counts the whole overnight, because the dashboard can only see when messages happened, not whether you were typing."
  },
  col_time_model: {
    short: 'Wall-clock time from sessions where this model was used the most.',
    body:
      "A single session can use multiple models. Each session is assigned to whichever model it spent the most money on, then this column sums those durations. Idle gaps are included."
  },
  col_duration: {
    short: 'How long this session lasted, from first message to last.',
    body:
      "If you stepped away and came back, that time counts. The dashboard only has message timestamps — it can't tell when you were typing vs. away from the keyboard."
  },
  col_started: { short: 'When the first message in this session was sent.' },
  col_top_model: {
    short:
      "The model this project used the most (by dollars). The percent shows how dominant it was.",
    body:
      'If it says opus-4 (80%), that means 80 cents of every dollar on this project went to Opus. 100% = the project only used one model.'
  }
}
