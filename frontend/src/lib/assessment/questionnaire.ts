import type {
  Bi,
  DirectionSuggestion,
  InterestTypeKey,
  StarMeta,
  WorkStyleKey,
} from "./types";

/* ───────────────────────────────────────────────
 *  1. 五颗星
 * ─────────────────────────────────────────────── */

export const STARS: Record<string, StarMeta> = {
  vision: {
    key: "vision",
    emoji: "🔭",
    name: { zh: "规划力", en: "Planning" },
    trait: { zh: "提前规划", en: "Forward planning" },
    note: { zh: "想得清方向，会提前安排下一步", en: "Seeing the direction and planning the next step" },
    titles: {
      low: { zh: "走一步看一步", en: "Wait-and-see" },
      mid: { zh: "心里有数", en: "Has a plan" },
      high: { zh: "长线棋手", en: "Long-game strategist" },
    },
    bright: {
      zh: "你习惯先画地图再出发，心里常有备选方案。",
      en: "You map the route before you leave, and usually keep a backup plan.",
    },
    dim: {
      zh: "未来这件事你还没怎么去想，容易被眼前的事推着走。",
      en: "You haven't thought much about the future yet, so urgent tasks tend to set your direction.",
    },
  },
  navigation: {
    key: "navigation",
    emoji: "🧭",
    name: { zh: "执行力", en: "Execution" },
    trait: { zh: "自我驱动", en: "Self-drive" },
    note: { zh: "说干就干，事情能做完", en: "Starting fast and actually finishing" },
    titles: {
      low: { zh: "先躺会儿再说", en: "Rest first" },
      mid: { zh: "稳步推进", en: "Steady progress" },
      high: { zh: "事不过夜型", en: "Next-day finisher" },
    },
    bright: {
      zh: "你想好之后真的会动手，哪怕只迈一小步。",
      en: "Once you decide, you actually move—even if it's just a small first step.",
    },
    dim: {
      zh: "想法不少，但容易被疲惫和琐事打断行动。",
      en: "You have plenty of ideas, but fatigue and daily chores often interrupt the follow-through.",
    },
  },
  curiosity: {
    key: "curiosity",
    emoji: "✨",
    name: { zh: "尝鲜力", en: "Novelty" },
    trait: { zh: "乐于探索", en: "Exploration" },
    note: { zh: "愿意尝试新东西、新领域", en: "Willing to try new things and fields" },
    titles: {
      low: { zh: "稳字当头", en: "Play it safe" },
      mid: { zh: "愿意试试", en: "Willing to try" },
      high: { zh: "尝鲜先锋", en: "Novelty pioneer" },
    },
    bright: {
      zh: "你对没见过的行业有天然的好奇，愿意去试。",
      en: "You're naturally curious about unfamiliar industries and willing to try.",
    },
    dim: {
      zh: "你更习惯待在熟悉的圈子，新领域接触得少。",
      en: "You tend to stay in familiar circles and have less exposure to new fields.",
    },
  },
  confidence: {
    key: "confidence",
    emoji: "🔥",
    name: { zh: "自信力", en: "Confidence" },
    trait: { zh: "敢于尝试", en: "Willingness to try" },
    note: { zh: "敢接没做过的事，不被「不够格」拦住", en: "Taking on unfamiliar work without feeling underqualified" },
    titles: {
      low: { zh: "总觉得自己不够格", en: "Not qualified enough" },
      mid: { zh: "敢试，偶尔打鼓", en: "Tries with some jitters" },
      high: { zh: "底气满格", en: "Full confidence" },
    },
    bright: {
      zh: "你相信自己能边做边补，不太被「不够格」拦住。",
      en: "You believe you can learn on the job and aren't stopped by feeling underqualified.",
    },
    dim: {
      zh: "你常觉得自己「还不够格」，这会让你推迟出发。",
      en: "You often feel not qualified enough, which makes you postpone starting.",
    },
  },
  network: {
    key: "network",
    emoji: "🫂",
    name: { zh: "协作力", en: "Collaboration" },
    trait: { zh: "善用人脉", en: "Using your network" },
    note: { zh: "能和人配合，身边有人可聊", en: "Working with others and having people to talk to" },
    titles: {
      low: { zh: "独行侠", en: "Lone wolf" },
      mid: { zh: "靠谱搭子", en: "Reliable partner" },
      high: { zh: "团队人形胶水", en: "Team glue" },
    },
    bright: {
      zh: "你身边有能聊转型的人，不是一个人在想。",
      en: "You have people to talk to about your transition—you're not figuring it out alone.",
    },
    dim: {
      zh: "转型这件事你多半在独自消化，缺少对话的人。",
      en: "You're mostly processing the transition alone, with few people to talk it through.",
    },
  },
};

/* ───────────────────────────────────────────────
 *  2. 九道情境题（规划力/执行力/尝鲜力/自信力各 2 题，协作力 1 题）
 *     选项 = 得分(1–5) + 风格标签
 * ─────────────────────────────────────────────── */

export interface QuestionOption {
  key: string;
  label: Bi;
  score: number;
  style: WorkStyleKey;
}

export interface AssessmentQuestion {
  id: string;
  star: keyof typeof STARS;
  text: Bi;
  hint: Bi;
  options: QuestionOption[];
}

export const QUESTIONS: AssessmentQuestion[] = [
  {
    id: "q1_quarter_plan",
    star: "vision",
    text: { zh: "团队要排下个季度的计划，你通常会怎么参与？", en: "Your team is planning next quarter. How do you usually get involved?" },
    hint: { zh: "没有对错，选最像你第一反应的那个。", en: "No right answer—pick what you'd do first." },
    options: [
      { key: "a", score: 5, style: "analysis", label: { zh: "先看数据和目标，把优先级列出来", en: "Check the data and goals first, then list priorities" } },
      { key: "b", score: 3, style: "collaboration", label: { zh: "先找相关同事对齐，听听大家怎么想", en: "Align with the relevant colleagues first and hear what they think" } },
      { key: "c", score: 2, style: "action", label: { zh: "先做最急的那件事，计划边做边调整", en: "Start with the most urgent task and adjust the plan as I go" } },
      { key: "d", score: 4, style: "steady", label: { zh: "先想哪里可能出问题，把风险排一排", en: "Think about what could go wrong and rank the risks first" } },
    ],
  },
  {
    id: "q2_three_years",
    star: "vision",
    text: { zh: "如果上司问你「三年后想做什么」，你会怎么回答？", en: "If your manager asks what you want to be doing in three years, how would you answer?" },
    hint: { zh: "想象你坐在那个会议室里。", en: "Picture yourself in that meeting room." },
    options: [
      { key: "a", score: 5, style: "analysis", label: { zh: "说清楚目标，也能说出第一步", en: "Give a clear goal and name the first step" } },
      { key: "b", score: 3, style: "collaboration", label: { zh: "先聊聊公司能给我什么机会", en: "Talk about what opportunities the company can offer me" } },
      { key: "c", score: 2, style: "action", label: { zh: "说个大概方向，走一步看一步", en: "Give a rough direction and figure it out as I go" } },
      { key: "d", score: 1, style: "steady", label: { zh: "不太想谈，怕说错", en: "Rather not discuss it—I'm afraid of saying the wrong thing" } },
    ],
  },
  {
    id: "q3_deadline",
    star: "navigation",
    text: { zh: "项目离 deadline 只剩一周，进度却落后了，你会先做什么？", en: "The project is due in a week but is behind schedule. What would you do first?" },
    hint: { zh: "压力下的第一反应最能说明问题。", en: "Your first reaction under pressure says a lot." },
    options: [
      { key: "a", score: 5, style: "analysis", label: { zh: "重新拆任务，砍掉不必要的工作", en: "Re-break down the tasks and cut what isn't necessary" } },
      { key: "b", score: 4, style: "collaboration", label: { zh: "拉团队重新分工，一起把进度抢回来", en: "Bring the team together to re-split the work and catch up" } },
      { key: "c", score: 2, style: "action", label: { zh: "先放一放，等 deadline 逼近再发力", en: "Leave it for now and push hard when the deadline gets close" } },
      { key: "d", score: 4, style: "steady", label: { zh: "先跟老板同步风险，再决定怎么推进", en: "Sync the risk with my manager first, then decide how to push forward" } },
    ],
  },
  {
    id: "q4_learn_skill",
    star: "navigation",
    text: { zh: "你想学一项技能为换岗做准备，但两周过去没什么进展，你会怎么办？", en: "You want to learn a skill for a job change, but two weeks later you've made little progress. What would you do?" },
    hint: { zh: "想想你真实的学习习惯。", en: "Think about how you actually learn." },
    options: [
      { key: "a", score: 5, style: "analysis", label: { zh: "复盘卡在哪里，再调整学习计划", en: "Review where I'm stuck, then adjust my learning plan" } },
      { key: "b", score: 4, style: "collaboration", label: { zh: "找个人一起学，互相监督", en: "Find someone to learn with and keep each other accountable" } },
      { key: "c", score: 3, style: "action", label: { zh: "凭感觉换个方法再试试", en: "Try a different approach by feel" } },
      { key: "d", score: 1, style: "steady", label: { zh: "先放一放，等工作不忙了再说", en: "Put it aside until work gets less busy" } },
    ],
  },
  {
    id: "q5_share_session",
    star: "curiosity",
    text: { zh: "别的部门办了一场分享会，内容跟你的工作没什么关系，你会怎么做？", en: "Another department is hosting a sharing session that has little to do with your work. What would you do?" },
    hint: { zh: "和工作无关的事，最能看出好奇心。", en: "What you do with unrelated topics reveals your curiosity." },
    options: [
      { key: "a", score: 5, style: "analysis", label: { zh: "去听，还会提前准备几个问题", en: "Go, and prepare a few questions in advance" } },
      { key: "b", score: 4, style: "collaboration", label: { zh: "去听，顺便认识几个其他部门的同事", en: "Go, and meet a few colleagues from that department" } },
      { key: "c", score: 3, style: "action", label: { zh: "看当天状态，有空就去", en: "See how I feel that day—go if I have time" } },
      { key: "d", score: 1, style: "steady", label: { zh: "不去，先把手里的事做完", en: "Skip it and finish what's on my plate first" } },
    ],
  },
  {
    id: "q6_other_roles",
    star: "curiosity",
    text: { zh: "过去三个月里，你有没有主动了解过其他岗位的人是怎么工作的？", en: "In the past three months, have you actively looked into how people in other roles work?" },
    hint: { zh: "诚实一点，这里没有标准答案。", en: "Be honest—there's no standard answer." },
    options: [
      { key: "a", score: 5, style: "analysis", label: { zh: "有，我还把了解到的内容整理过", en: "Yes, and I organized what I learned" } },
      { key: "b", score: 4, style: "collaboration", label: { zh: "有，我找其他部门的人聊过", en: "Yes, I talked with people from other departments" } },
      { key: "c", score: 2, style: "action", label: { zh: "刷到过一些，但没有仔细看", en: "I've scrolled past some, but didn't look closely" } },
      { key: "d", score: 1, style: "steady", label: { zh: "没有，现在的工作已经够忙了", en: "No—my current workload is already heavy enough" } },
    ],
  },
  {
    id: "q7_new_scope",
    star: "confidence",
    text: { zh: "跨部门项目要你负责一块从没做过的工作，你会怎么应对？", en: "A cross-team project needs you to own something you've never done. How would you handle it?" },
    hint: { zh: "注意你的第一反应，而不是「应该」。", en: "Notice your first reaction, not what you think you should do." },
    options: [
      { key: "a", score: 5, style: "analysis", label: { zh: "先拆清楚需要什么，缺什么就补什么", en: "Break down what's needed and fill the gaps" } },
      { key: "b", score: 4, style: "collaboration", label: { zh: "找做过的人请教，边问边做", en: "Ask someone who's done it and learn while doing" } },
      { key: "c", score: 5, style: "action", label: { zh: "先接下来，做不好再调整", en: "Take it on first and adjust if it doesn't go well" } },
      { key: "d", score: 1, style: "steady", label: { zh: "想推掉，或者让别人先上", en: "Want to decline or let someone else go first" } },
    ],
  },
  {
    id: "q8_seventy_percent",
    star: "confidence",
    text: { zh: "你看到一个岗位，自己的背景只匹配 70% 的要求，你会怎么做？", en: "You see a role that matches only 70% of your background. What would you do?" },
    hint: { zh: "真实场景里，你会怎么选？", en: "In a real situation, what would you choose?" },
    options: [
      { key: "a", score: 4, style: "analysis", label: { zh: "把要求和自己的经历逐条对照，再决定", en: "Compare each requirement with my experience before deciding" } },
      { key: "b", score: 4, style: "collaboration", label: { zh: "找正在做这个岗位的人聊聊，再决定", en: "Talk to someone doing the job before deciding" } },
      { key: "c", score: 5, style: "action", label: { zh: "先投了再说，不会的边做边补", en: "Apply first and fill the gaps on the job" } },
      { key: "d", score: 2, style: "steady", label: { zh: "等准备到 90% 再投", en: "Wait until I'm 90% ready before applying" } },
    ],
  },
  {
    id: "q9_who_knows",
    star: "network",
    text: { zh: "你想换方向这件事，现在工作里有谁知道吗？", en: "Does anyone at work know you're thinking about changing direction?" },
    hint: { zh: "这一题不评判，只看你现在的支持系统。", en: "No judgment—this is about your current support system." },
    options: [
      { key: "a", score: 5, style: "collaboration", label: { zh: "有，同事或前同事知道，我们经常聊", en: "Yes, current or former colleagues know—we talk often" } },
      { key: "b", score: 4, style: "collaboration", label: { zh: "有一两个信得过的人知道", en: "One or two trusted people know" } },
      { key: "c", score: 2, style: "steady", label: { zh: "谁都没说，只在网上看别人的经验", en: "No one—I only read others' experiences online" } },
      { key: "d", score: 1, style: "steady", label: { zh: "谁都没说，怕影响现在的工作", en: "No one—I'm afraid it would affect my current job" } },
    ],
  },
];

/** 星 → 题目映射，供计分使用 */
export const QUESTIONS_BY_STAR: Record<string, string[]> = QUESTIONS.reduce(
  (acc, q) => {
    (acc[q.star] ??= []).push(q.id);
    return acc;
  },
  {} as Record<string, string[]>
);

/* ───────────────────────────────────────────────
 *  3. 卡点（CDDQ 改编，最多选 2 个）
 * ─────────────────────────────────────────────── */

export interface PainPoint {
  id: string;
  label: Bi;
  cddq: Bi;
  advice: Bi;
}

export const PAIN_POINTS: PainPoint[] = [
  {
    id: "no_roles",
    label: { zh: "不知道外面有哪些岗位适合我", en: "I don't know what roles out there fit me" },
    cddq: { zh: "缺乏职业信息", en: "Lack of career information" },
    advice: {
      zh: "每周了解 2 个相邻岗位的「一天是怎么过的」，先把选项看全。",
      en: "Each week, look into how 2 adjacent roles spend their day, so you can see the full set of options.",
    },
  },
  {
    id: "no_self",
    label: { zh: "不清楚自己想要什么", en: "I'm not sure what I actually want" },
    cddq: { zh: "缺乏自我信息", en: "Lack of self-knowledge" },
    advice: {
      zh: "先别选方向，做 3 个小实验，记下每个让你有精神还是没精神。",
      en: "Don't pick a direction yet. Run 3 small experiments and note which ones energize you.",
    },
  },
  {
    id: "inner_conflict",
    label: { zh: "想要的几件事互相冲突，比如稳定和成长", en: "What I want conflicts—e.g. stability vs. growth" },
    cddq: { zh: "内部冲突", en: "Internal conflict" },
    advice: {
      zh: "把互相冲突的几件事各写下来，排出你最不愿放弃的一个。",
      en: "Write down the conflicting wants and rank the one you're least willing to give up.",
    },
  },
  {
    id: "outer_conflict",
    label: { zh: "家人朋友不太支持", en: "Family or friends aren't supportive" },
    cddq: { zh: "外部冲突", en: "External conflict" },
    advice: {
      zh: "先找 1 位有过转型经历的人聊，再决定怎么跟家人说。",
      en: "Talk to someone who has made a transition first, then decide how to talk to your family.",
    },
  },
  {
    id: "not_now",
    label: { zh: "现在工作太忙，觉得不是时候", en: "Work is too busy—it doesn't feel like the right time" },
    cddq: { zh: "准备不足（动机与时机）", en: "Insufficient readiness (motivation & timing)" },
    advice: {
      zh: "不用现在转，先做一个 2 周的小步，把选项留着。",
      en: "You don't need to switch now. Take one 2-week small step and keep your options open.",
    },
  },
  {
    id: "fear_wrong",
    label: { zh: "怕选错，一直拿不定主意", en: "Afraid of choosing wrong, so I keep hesitating" },
    cddq: { zh: "犹豫不决与不合理信念", en: "Indecision & dysfunctional beliefs" },
    advice: {
      zh: "把「选定」换成「试一试 4 周」，用小成本验证。",
      en: "Replace “commit forever” with “try it for 4 weeks” and validate at low cost.",
    },
  },
];

/* ───────────────────────────────────────────────
 *  4. 兴趣卡片（仅路径 A，恰好选 3 张）
 * ─────────────────────────────────────────────── */

export interface InterestCard {
  id: string;
  label: Bi;
  type: InterestTypeKey;
}

export const INTEREST_TYPE_LABELS: Record<InterestTypeKey, Bi> = {
  explore: { zh: "探究", en: "Explore" },
  create: { zh: "创造", en: "Create" },
  drive: { zh: "推动", en: "Drive" },
  companion: { zh: "陪伴", en: "Support" },
  order: { zh: "秩序", en: "Organize" },
  build: { zh: "动手", en: "Build" },
};

export const INTEREST_CARDS: InterestCard[] = [
  { id: "solve_problem", type: "explore", label: { zh: "拆解一个复杂问题，找出原因", en: "Break down a complex problem and find the cause" } },
  { id: "build_thing", type: "build", label: { zh: "亲手搭建或修好一个东西", en: "Build or fix something with my own hands" } },
  { id: "design_thing", type: "create", label: { zh: "设计一个让人眼前一亮的东西", en: "Design something that makes people look twice" } },
  { id: "public_talk", type: "drive", label: { zh: "做一次有说服力的公开分享", en: "Give a persuasive public talk" } },
  { id: "ship_project", type: "drive", label: { zh: "带一群人把项目推到上线", en: "Lead a group to ship a project" } },
  { id: "user_research", type: "explore", label: { zh: "做一份用户访谈和研究", en: "Run user interviews and research" } },
  { id: "one_on_one", type: "companion", label: { zh: "一对一陪人想清楚他的难题", en: "Help someone think through their problem one-on-one" } },
  { id: "organize_process", type: "order", label: { zh: "把杂乱的流程整理成体系", en: "Turn messy processes into a system" } },
];

/* ───────────────────────────────────────────────
 *  5. 起点（只影响报告语气，不进星图）
 * ─────────────────────────────────────────────── */

export interface StartingPoint {
  id: string;
  label: Bi;
  tone: Bi;
}

export const STARTING_POINTS: StartingPoint[] = [
  {
    id: "escape",
    label: { zh: "我受够了现在的状态，想先离开", en: "I've had enough of my current state and want to leave first" },
    tone: {
      zh: "你的起点更像「先离开」：先让自己恢复，再选方向，不必急着找到热情。",
      en: "Your starting point is more “leave first”: recover, then choose a direction. You don't need to find your passion immediately.",
    },
  },
  {
    id: "approach",
    label: { zh: "我想去某个地方，只差一个入口", en: "I want to go somewhere specific—I just need an entrance" },
    tone: {
      zh: "你已经有想去的地方，现在缺的是一个低风险的入口。",
      en: "You already know where you want to go. What's missing is a low-risk way in.",
    },
  },
  {
    id: "mixed",
    label: { zh: "两种都有，说不清", en: "Both—it's hard to say" },
    tone: {
      zh: "离开和奔赴都有，这很常见，用小实验看看哪边更强。",
      en: "Both leaving and moving toward something are present. That's common—use small experiments to see which is stronger.",
    },
  },
  {
    id: "fog",
    label: { zh: "我还没想清为什么想转", en: "I haven't figured out why I want to change" },
    tone: {
      zh: "还没想清为什么想转，也是个有效起点，先从探索开始。",
      en: "Not knowing why you want to change is a valid starting point. Start with exploration.",
    },
  },
];

/* ───────────────────────────────────────────────
 *  6. 职场风格（不计入星图）
 * ─────────────────────────────────────────────── */

export interface WorkStyleMeta {
  key: WorkStyleKey;
  name: Bi;
  nickname: Bi;
  desc: Bi;
  strengths: Bi[];
}

export const WORK_STYLES: Record<WorkStyleKey, WorkStyleMeta> = {
  analysis: {
    key: "analysis",
    name: { zh: "分析型", en: "Analytical" },
    nickname: { zh: "团队拆解担当", en: "The team's breakdown specialist" },
    desc: { zh: "习惯先把事情拆清楚，再行动", en: "You clarify the pieces before you act" },
    strengths: [
      { zh: "拆解问题", en: "Problem breakdown" },
      { zh: "条理清晰", en: "Clear structure" },
      { zh: "数据意识", en: "Data mindset" },
    ],
  },
  collaboration: {
    key: "collaboration",
    name: { zh: "协作型", en: "Collaborative" },
    nickname: { zh: "团队共识推手", en: "The team's consensus driver" },
    desc: { zh: "习惯拉上别人一起想，靠共识推进", en: "You bring others in and move through consensus" },
    strengths: [
      { zh: "沟通协调", en: "Communication" },
      { zh: "关系建设", en: "Relationship building" },
      { zh: "共识推动", en: "Consensus driving" },
    ],
  },
  action: {
    key: "action",
    name: { zh: "行动型", en: "Action-oriented" },
    nickname: { zh: "团队冲锋先锋", en: "The team's front-runner" },
    desc: { zh: "习惯先动起来，边做边调", en: "You start moving and adjust along the way" },
    strengths: [
      { zh: "快速启动", en: "Fast starts" },
      { zh: "敢于试错", en: "Comfort with trial and error" },
      { zh: "执行力", en: "Execution" },
    ],
  },
  steady: {
    key: "steady",
    name: { zh: "稳健型", en: "Steady" },
    nickname: { zh: "团队定盘星", en: "The team's anchor" },
    desc: { zh: "习惯先看风险，把底盘稳住再推进", en: "You check the risks and stabilize the base before moving" },
    strengths: [
      { zh: "风险意识", en: "Risk awareness" },
      { zh: "细致稳妥", en: "Careful execution" },
      { zh: "可靠", en: "Reliability" },
    ],
  },
};

/** 风格并列时的固定优先顺序 */
export const WORK_STYLE_ORDER: WorkStyleKey[] = [
  "analysis",
  "collaboration",
  "action",
  "steady",
];

/* ───────────────────────────────────────────────
 *  7. 十二种星格（先判两种特殊，再取排名前两颗星）
 * ─────────────────────────────────────────────── */

export interface StarType {
  key: string;
  name: Bi;
  tagline: Bi;
  special?: boolean;
}

export const STAR_TYPES: Record<string, StarType> = {
  "01": {
    key: "01",
    name: { zh: "靠谱操盘手", en: "Reliable Operator" },
    tagline: { zh: "想得清，也做得出来", en: "Sees the plan and makes it happen" },
  },
  "02": {
    key: "02",
    name: { zh: "风口观察员", en: "Trend Watcher" },
    tagline: { zh: "对新趋势敏感，总能看到下一步", en: "Sensitive to new trends and always spotting the next step" },
  },
  "03": {
    key: "03",
    name: { zh: "胸有成竹派", en: "Confident Planner" },
    tagline: { zh: "路线想好了，也相信自己走得通", en: "The route is planned, and you believe you can walk it" },
  },
  "04": {
    key: "04",
    name: { zh: "会议室调停人", en: "Meeting Room Mediator" },
    tagline: { zh: "能把不同意见接到同一个方向", en: "Bringing different opinions into one direction" },
  },
  "12": {
    key: "12",
    name: { zh: "开路先锋", en: "Pathfinder" },
    tagline: { zh: "没有路？那我先踩出一条", en: "No path? I'll make one" },
  },
  "13": {
    key: "13",
    name: { zh: "行动卷王", en: "Action Machine" },
    tagline: { zh: "说干就干，不等准备好", en: "Start now, no waiting to be ready" },
  },
  "14": {
    key: "14",
    name: { zh: "跨部门推土机", en: "Cross-Team Bulldozer" },
    tagline: { zh: "拉上大家一起，把事推到落地", en: "Bring everyone along and push it to launch" },
  },
  "23": {
    key: "23",
    name: { zh: "试试再说派", en: "Try-First Type" },
    tagline: { zh: "新东西？先试试再说", en: "Something new? Let me try it first" },
  },
  "24": {
    key: "24",
    name: { zh: "点子合伙人", en: "Idea Partner" },
    tagline: { zh: "爱找新玩法，也爱拉人一起玩", en: "Loves new ways of doing things—and bringing people along" },
  },
  "34": {
    key: "34",
    name: { zh: "办公室小太阳", en: "Office Sunshine" },
    tagline: { zh: "我一出场，大家都放松了", en: "When I show up, everyone relaxes" },
  },
  penta: {
    key: "penta",
    name: { zh: "五边形战士", en: "Pentagon All-Rounder" },
    tagline: { zh: "五颗星都亮，罕见款", en: "All five stars shine—a rare find" },
    special: true,
  },
  slow: {
    key: "slow",
    name: { zh: "慢热潜力股", en: "Slow-Burn Potential" },
    tagline: { zh: "还在蓄力，哪颗星都有潜力亮", en: "Still charging—every star has potential" },
    special: true,
  },
};

/* ───────────────────────────────────────────────
 *  8. 方向库与技能（演示用小库，正式版需换真实岗位数据）
 * ─────────────────────────────────────────────── */

const skill = {
  userResearch: { zh: "用户研究方法", en: "User research methods" },
  dataAnalysis: { zh: "数据分析", en: "Data analysis" },
  researchReport: { zh: "研究报告表达", en: "Research reporting" },
  dataViz: { zh: "数据可视化", en: "Data visualization" },
  business: { zh: "业务理解", en: "Business understanding" },
  prototype: { zh: "原型设计", en: "Prototyping" },
  projectMgmt: { zh: "项目管理", en: "Project management" },
  content: { zh: "内容策划", en: "Content planning" },
  communication: { zh: "沟通与谈判", en: "Communication & negotiation" },
  learningDesign: { zh: "学习设计", en: "Learning design" },
  process: { zh: "流程设计", en: "Process design" },
  coding: { zh: "编程基础", en: "Programming fundamentals" },
  systemDesign: { zh: "系统设计", en: "System design" },
};

export const DIRECTION_LIBRARY: Record<InterestTypeKey, DirectionSuggestion[]> = {
  explore: [
    {
      key: "ux_researcher",
      title: { zh: "用户研究员", en: "UX Researcher" },
      description: { zh: "通过访谈、问卷和数据理解用户，为产品决策提供依据", en: "Understand users through interviews, surveys and data to inform product decisions" },
      interestType: "explore",
      interestLabel: INTEREST_TYPE_LABELS.explore,
      skills: [skill.userResearch, skill.dataAnalysis, skill.researchReport],
      priority: "primary",
    },
    {
      key: "data_analyst",
      title: { zh: "数据分析师", en: "Data Analyst" },
      description: { zh: "用数据发现问题和机会，支持业务决策", en: "Find problems and opportunities in data to support business decisions" },
      interestType: "explore",
      interestLabel: INTEREST_TYPE_LABELS.explore,
      skills: [skill.dataAnalysis, skill.dataViz, skill.business],
      priority: "reference",
    },
  ],
  create: [
    {
      key: "ux_designer",
      title: { zh: "用户体验设计师", en: "UX Designer" },
      description: { zh: "把用户需求变成好用、好看的产品体验", en: "Turn user needs into usable, delightful product experiences" },
      interestType: "create",
      interestLabel: INTEREST_TYPE_LABELS.create,
      skills: [skill.userResearch, skill.prototype, skill.projectMgmt],
      priority: "primary",
    },
    {
      key: "design_strategist",
      title: { zh: "设计策略师", en: "Design Strategist" },
      description: { zh: "平衡用户需求与商业目标，制定设计方向", en: "Balance user needs with business goals to set design direction" },
      interestType: "create",
      interestLabel: INTEREST_TYPE_LABELS.create,
      skills: [skill.business, skill.userResearch, skill.communication],
      priority: "reference",
    },
  ],
  drive: [
    {
      key: "product_manager",
      title: { zh: "产品经理", en: "Product Manager" },
      description: { zh: "统筹需求、资源与节奏，推动产品落地", en: "Coordinate needs, resources and pace to ship products" },
      interestType: "drive",
      interestLabel: INTEREST_TYPE_LABELS.drive,
      skills: [skill.projectMgmt, skill.business, skill.dataAnalysis],
      priority: "primary",
    },
    {
      key: "project_ops_manager",
      title: { zh: "项目 / 运营经理", en: "Project / Operations Manager" },
      description: { zh: "拆解目标、协调资源，保证事情按节奏推进", en: "Break down goals and coordinate resources to keep things moving" },
      interestType: "drive",
      interestLabel: INTEREST_TYPE_LABELS.drive,
      skills: [skill.projectMgmt, skill.dataAnalysis, skill.communication],
      priority: "reference",
    },
  ],
  companion: [
    {
      key: "learning_designer",
      title: { zh: "培训与学习设计", en: "Learning Experience Designer" },
      description: { zh: "把经验变成别人学得会的课程和体验", en: "Turn experience into courses and experiences others can learn from" },
      interestType: "companion",
      interestLabel: INTEREST_TYPE_LABELS.companion,
      skills: [skill.learningDesign, skill.content, skill.communication],
      priority: "primary",
    },
    {
      key: "customer_success",
      title: { zh: "客户成功经理", en: "Customer Success Manager" },
      description: { zh: "帮助客户用好产品，长期维护关系", en: "Help customers get value from the product and maintain long-term relationships" },
      interestType: "companion",
      interestLabel: INTEREST_TYPE_LABELS.companion,
      skills: [skill.communication, skill.business, skill.dataAnalysis],
      priority: "reference",
    },
  ],
  order: [
    {
      key: "ops_process_manager",
      title: { zh: "运营流程经理", en: "Operations Process Manager" },
      description: { zh: "把杂乱的流程理顺成可复制的体系", en: "Turn messy workflows into replicable systems" },
      interestType: "order",
      interestLabel: INTEREST_TYPE_LABELS.order,
      skills: [skill.process, skill.dataAnalysis, skill.projectMgmt],
      priority: "primary",
    },
    {
      key: "pmo",
      title: { zh: "项目管控 PMO", en: "PMO" },
      description: { zh: "跟踪进度与风险，保证交付质量", en: "Track progress and risk to ensure delivery quality" },
      interestType: "order",
      interestLabel: INTEREST_TYPE_LABELS.order,
      skills: [skill.projectMgmt, skill.process, skill.researchReport],
      priority: "reference",
    },
  ],
  build: [
    {
      key: "software_engineer",
      title: { zh: "软件工程师", en: "Software Engineer" },
      description: { zh: "把方案变成可运行的产品", en: "Turn ideas into working products" },
      interestType: "build",
      interestLabel: INTEREST_TYPE_LABELS.build,
      skills: [skill.coding, skill.systemDesign, skill.projectMgmt],
      priority: "primary",
    },
    {
      key: "support_engineer",
      title: { zh: "技术支持工程师", en: "Technical Support Engineer" },
      description: { zh: "解决客户的技术问题，连接产品与用户", en: "Solve customer technical issues and connect product with users" },
      interestType: "build",
      interestLabel: INTEREST_TYPE_LABELS.build,
      skills: [skill.coding, skill.communication, skill.business],
      priority: "reference",
    },
  ],
};

/** 路径 B：目标岗位关键词 → 兴趣类型（从上到下，命中即停） */
export const TARGET_KEYWORD_RULES: { type: InterestTypeKey; keywords: string[] }[] = [
  { type: "create", keywords: ["设计", "创意", "内容", "品牌", "视觉", "design", "creative", "brand", "content"] },
  { type: "explore", keywords: ["研究", "数据", "分析", "策略", "research", "data", "analyst", "strategy"] },
  { type: "companion", keywords: ["教育", "培训", "咨询", "教练", "客户", "education", "training", "consult", "coach", "customer"] },
  { type: "order", keywords: ["财务", "流程", "行政", "合规", "finance", "process", "admin", "compliance", "operations"] },
  { type: "build", keywords: ["开发", "工程", "硬件", "技术", "程序", "developer", "engineer", "technical", "software"] },
];
