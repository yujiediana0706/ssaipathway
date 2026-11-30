import type { Bi } from "./types";

/** 答题流程里的小北台词与界面文案（中英双语） */
export const FLOW = {
  questionDone: [
    { zh: "记下了。", en: "Noted." },
    { zh: "明白～", en: "Got it." },
    { zh: "收到。", en: "Okay." },
    { zh: "这个选择挺像你。", en: "That sounds like you." },
  ] as Bi[],

  pain: {
    intro: {
      zh: "九道情境题做完了。最后这段，我想知道你**现在**最卡的地方。",
      en: "That's the nine scenarios done. Now I want to know what's blocking you **right now**.",
    },
    title: { zh: "现在最卡你的是什么？", en: "What's blocking you most right now?" },
    hint: { zh: "最多选 2 个。选最贴近你当下状态的就好。", en: "Pick up to 2. Choose what's closest to how you feel now." },
    confirm: { zh: "就这两个，继续", en: "These two—continue" },
    needOne: { zh: "至少选 1 个再继续～", en: "Pick at least one to continue." },
    ack: {
      zh: "收到。卡点不是你的问题，它更像一个需要被拆开的路标。",
      en: "Got it. A blocker isn't a personal failure—it's a signpost that needs to be unpacked.",
    },
  },

  interests: {
    intro: {
      zh: "你还没锁定方向，那我们换个角度：先看你**想做什么**，而不是**能做什么**。",
      en: "You haven't locked a direction yet, so let's flip it: what do you **want** to do, not what you **can** do.",
    },
    title: { zh: "下面这些工作任务，你最想做哪 3 件？", en: "Which 3 of these work tasks would you most want to do?" },
    hint: { zh: "恰好选 3 张，选完点继续。", en: "Pick exactly 3, then continue." },
    confirm: { zh: "选好了，继续", en: "Done—continue" },
    needThree: { zh: "需要恰好选 3 张～", en: "Please pick exactly 3." },
    ack: {
      zh: "这三张卡片会决定我优先给你看哪些方向。",
      en: "These three cards decide which directions I show you first.",
    },
  },

  starting: {
    intro: {
      zh: "最后一个关于「你为什么想转」的问题。没有标准答案，只影响我跟你说话的方式。",
      en: "One last question about why you want to change. No right answer—it only shapes how I talk to you.",
    },
    title: { zh: "对现在这份工作，哪句话更像你？", en: "Which sentence sounds more like you about your current job?" },
    hint: { zh: "选一个就好，会马上进入下一步。", en: "Pick one—it moves straight to the next step." },
    ack: {
      zh: "明白，我会按这个起点来跟你聊。",
      en: "Understood—I'll meet you at this starting point.",
    },
  },

  open: {
    intro: {
      zh: "如果下周一不用做现在的工作，你会偷偷搜什么？",
      en: "If you didn't have to do your current job next Monday, what would you secretly search for?",
    },
    hint: {
      zh: "文字或语音都行。选填，但写一句会让报告更贴近你。",
      en: "Text or voice. Optional, but one sentence makes the report more personal.",
    },
    skip: { zh: "暂时想不到，跳过", en: "Nothing comes to mind—skip" },
    ack: {
      zh: "这句我记下了，会优先当作你的真实意愿。",
      en: "I've noted that and will treat it as your real preference.",
    },
  },

  resume: {
    intro: {
      zh: "接下来可以传一份简历。它只用于技能地图和差距分析，不会拿来改星图分数。",
      en: "Next, you can upload a resume. It's only used for the skill map and gap analysis—never to change your star scores.",
    },
    upload: { zh: "📎 上传简历", en: "📎 Upload resume" },
    later: { zh: "稍后再上传", en: "Upload later" },
    uploading: { zh: "正在上传并解析简历，大概需要十几秒…", en: "Uploading and parsing your resume—this may take a few seconds…" },
    parsed: { zh: "已读取 {count} 字", en: "{count} characters parsed" },
    ack: {
      zh: "读完啦，我看到了简历里的经历和技能，会在报告里逐条对照。",
      en: "Read it. I can see the experience and skills and will map them in the report.",
    },
    empty: {
      zh: "文件收到了，但没能读出文字（可能是扫描版）。报告会先基于你的选择和背景生成。",
      en: "The file arrived, but I couldn't extract text (it may be a scan). The report will use your answers and background for now.",
    },
    fail: {
      zh: "简历上传遇到网络问题，这次先不阻塞你，报告会基于选择和背景生成。",
      en: "The upload hit a network issue. I won't block you—the report will use your answers and background.",
    },
    skipAck: {
      zh: "没问题。没有简历，我会明确说明技能差距只是估计。",
      en: "No problem. Without a resume, I'll clearly mark skill gaps as estimates.",
    },
  },

  jd: {
    intro: {
      zh: "你有明确目标岗位，可以再贴一段真实 JD，我会用它校准岗位差距。",
      en: "Since you have a target role, you can paste a real JD and I'll use it to calibrate the gap.",
    },
    title: { zh: "粘贴目标岗位的 JD（选填）", en: "Paste the target JD (optional)" },
    hint: { zh: "直接粘贴岗位职责和要求即可，不需要整理格式。", en: "Just paste the responsibilities and requirements—no formatting needed." },
    submit: { zh: "贴好了，生成报告", en: "Done—generate the report" },
    skip: { zh: "没有 JD，直接生成", en: "No JD—generate now" },
    ack: {
      zh: "收到，我会把 JD 要求和你的经历逐条对照。",
      en: "Got it. I'll compare the JD requirements with your experience line by line.",
    },
  },

  generate: {
    zh: "信息齐了。我正在把星图、卡点、兴趣和简历放在一起，生成你的转型诊断报告…",
    en: "That's everything. I'm combining your star map, blockers, interests and resume into your transition report…",
  },
} as const;
