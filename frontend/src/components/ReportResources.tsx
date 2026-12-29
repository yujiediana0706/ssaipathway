"use client";

/**
 * 报告里的「接下来可以做什么」：按方向 + 第一优先级差距给具体动作。
 * 内容是按方向维护的，不是通用清单；匹配不到时回退到转型通用版。
 */

interface LearnItem {
  platform: string;
  name: string;
  time: string;
  note: string;
}

interface Track {
  key: string;
  keywords: string[];
  linkedinKeywords: string[];
  whoToFind: string;
  message: string;
  learn: LearnItem[];
  bootcamp: string;
}

const TRACKS: Track[] = [
  {
    key: "education",
    keywords: ["教育", "美育", "教师", "老师", "课程", "教研", "儿童", "education", "teacher", "curriculum"],
    linkedinKeywords: ["儿童美育 教研", "美术教育 课程设计", "curriculum designer", "education consultant"],
    whoToFind:
      "筛 3–8 年、现在就职于目标机构（少儿美术机构、素质教育公司、国际学校）的教研负责人或课程总监，优先找最近半年发过课程/招聘动态的人。",
    message:
      "您好，我在做儿童美育方向的课程设计，看到您在 XX 负责教研。我在整理 3–6 岁段的课程结构，想请教一个问题：你们招老师时最看重哪两点？如果不方便细聊，给我一个方向也行，谢谢。",
    learn: [
      {
        platform: "Coursera",
        name: "Learning How to Learn",
        time: "约 15 小时 / 4 周",
        note: "先把「怎么学」跑通，后面看课程设计不容易半途放弃。",
      },
      {
        platform: "B 站",
        name: "儿童美术课程设计 / 教案拆解合集",
        time: "挑播放量最高的 10 集，约 5 小时",
        note: "边看边写一份 4 节课的大纲，这就是你的第一个作品。",
      },
    ],
    bootcamp:
      "如果你完全没有课堂经验、又想在 3 个月内进机构，线下带课的岗前班值得花（重点看有没有真实试讲和督课）；纯线上录播的课程设计班，多数可以自己看视频替代。",
  },
  {
    key: "product",
    keywords: ["产品经理", "产品", "AI 产品", "需求", "PRD", "product", "pm"],
    linkedinKeywords: ["AI 产品经理", "product manager AI", "增长产品经理", "B 端产品"],
    whoToFind:
      "筛目标公司里 3–8 年的产品经理，优先看主页写过 AI / 增长项目复盘的人；同城 + 同行业各找 5 个，比海投冷邮件有效。",
    message:
      "你好，看到你在 XX 做 AI 产品。我在做运营，最近自己跑了一个用 LLM 做客服工单摘要的小项目（一页说明，方便的话我发你）。想请教：你们评估这类需求时，最先看哪个指标？",
    learn: [
      {
        platform: "Coursera",
        name: "AI For Everyone（吴恩达）",
        time: "约 6 小时 / 2 周",
        note: "先建立「什么该用 AI、什么不该」的判断，面试聊需求时不露怯。",
      },
      {
        platform: "Udemy",
        name: "评分 4.5 以上的 Product Management 基础课",
        time: "约 8 小时",
        note: "只挑一门，看完立刻把课程作业写成你自己的 PRD。",
      },
      {
        platform: "B 站 / 小宇宙",
        name: "完整 PRD 拆解视频 2 个 +《产品沉思录》通勤听",
        time: "每周 2 小时",
        note: "通勤听播客，周末看拆解，成本最低。",
      },
    ],
    bootcamp:
      "差距在「没有完整项目、没人给反馈」时，带 1v1 评审和真实企业项目的训练营值得报（8k–25k 区间）；只给录播 + 社群答疑的，不如自己按课程作业做一个项目。判断标准：能不能看到往期学员的 PRD 和就业去向名单。",
  },
  {
    key: "data",
    keywords: ["数据", "分析", "SQL", "Python", "BI", "data", "analyst"],
    linkedinKeywords: ["数据分析师", "商业分析", "data analyst", "BI 分析师"],
    whoToFind:
      "筛目标行业里 2–6 年的数据分析师，优先找发过看板/取数踩坑内容的人；避免只找总监级，回复率低。",
    message:
      "你好，看到你在 XX 做数据分析。我在补 SQL 和指标体系，手上有一个用公开数据做的转化分析小项目。想请教：你们团队看新人时，最在意 SQL 熟练度还是业务理解？",
    learn: [
      {
        platform: "SQLBolt / LeetCode SQL 50",
        name: "SQL 基础到聚合",
        time: "约 10 小时 / 2 周",
        note: "先刷完这 50 题，取数面试基本够用。",
      },
      {
        platform: "Coursera",
        name: "Google Data Analytics（只学前 3 门）",
        time: "约 6 周，每周 5–6 小时",
        note: "不用整张证书，前三门覆盖表格、SQL、可视化。",
      },
      {
        platform: "B 站",
        name: "指标体系 / 业务分析实战合集",
        time: "约 6 小时",
        note: "跟着做一份自己的看板，截图放进作品集。",
      },
    ],
    bootcamp:
      "如果目标是 3 个月内转岗且公司内部有数据岗，内部转岗 + 自学通常够；完全跨行、需要项目背书时再考虑带真实业务数据的训练营，警惕「包就业」承诺。",
  },
  {
    key: "tech",
    keywords: ["开发", "工程师", "前端", "后端", "全栈", "独立开发", "developer", "engineer", "coding"],
    linkedinKeywords: ["独立开发者", "前端工程师", "全栈工程师", "indie developer"],
    whoToFind:
      "筛做过独立产品、有公开 GitHub 或作品链接的人，以及目标公司的技术负责人；技术人更认作品，不认简历措辞。",
    message:
      "你好，看到你做的 XX 产品。我在转开发，最近用 Next.js 做了一个小工具（附链接）。想请教：如果我想把这类小工具做到能收订阅，下一步最该补的是支付还是获客？",
    learn: [
      {
        platform: "freeCodeCamp",
        name: "Responsive Web Design",
        time: "约 20 小时 / 3 周",
        note: "先把 HTML/CSS 打牢，做 3 个小页面当作品。",
      },
      {
        platform: "Next.js 官方教程",
        name: "Learn Next.js（Dashboard App）",
        time: "约 6 小时",
        note: "跟着做完就有一个能部署上线的完整项目。",
      },
      {
        platform: "B 站",
        name: "全栈项目实战（挑一个能上线的）",
        time: "20 集左右，每晚 1 小时",
        note: "只挑一个做完，别同时开三个。",
      },
    ],
    bootcamp:
      "只在「需要同伴和 deadline 才能坚持」时考虑训练营；技术方向更看作品，把钱花在能产出 2–3 个可上线项目的地方，而不是证书。",
  },
  {
    key: "ops",
    keywords: ["运营", "市场", "增长", "投放", "内容", "品牌", "marketing", "growth", "operations"],
    linkedinKeywords: ["内容运营", "增长运营", "用户运营", "growth marketing"],
    whoToFind:
      "筛目标品类（如教育、消费品）里 2–6 年的运营，优先找主页写了具体数据结果（涨粉、转化率）的人。",
    message:
      "你好，看到你在 XX 做增长。我在运营岗，最近把一个小红书账号从 0 做到 3k 粉（附复盘）。想请教：你们判断内容值不值得继续投，主要看哪两个数？",
    learn: [
      {
        platform: "Coursera",
        name: "Digital Marketing 基础课（挑评分最高的一门）",
        time: "约 10 小时 / 3 周",
        note: "补齐投放和渠道的基本概念。",
      },
      {
        platform: "B 站",
        name: "小红书 / 抖音投放实操合集",
        time: "约 6 小时",
        note: "看完立刻开一个小号跑 10 条内容，数据比证书有用。",
      },
      {
        platform: "小宇宙",
        name: "运营 / 增长类播客",
        time: "每周 2 小时",
        note: "通勤听，积累案例语言。",
      },
    ],
    bootcamp:
      "运营岗更看实操数据，除非你要进大厂且缺系统方法论，否则不建议买高价训练营；把预算换成小额投放测试更划算。",
  },
  {
    key: "design",
    keywords: ["设计", "交互", "UX", "UI", "视觉", "design"],
    linkedinKeywords: ["交互设计师", "UX designer", "产品设计师", "UI 设计"],
    whoToFind:
      "筛目标公司 2–6 年的产品/交互设计师，优先看有 Behance、站酷或个人作品站的人。",
    message:
      "你好，看到你在 XX 做交互设计。我在转 UX，最近重做了你产品的注册流程（附前后对比）。想请教：如果我要补一个完整的案例，你建议从调研还是交互稿开始？",
    learn: [
      {
        platform: "Coursera",
        name: "Google UX Design（前 3 门）",
        time: "约 8 周，每周 5 小时",
        note: "前三门足够做出一个完整案例的骨架。",
      },
      {
        platform: "Figma 官方教程",
        name: "Figma 基础到组件",
        time: "约 4 小时",
        note: "工具先顺手，再谈方法。",
      },
      {
        platform: "B 站",
        name: "交互设计案例拆解",
        time: "约 5 小时",
        note: "跟着拆 3 个 App，整理成自己的案例笔记。",
      },
    ],
    bootcamp:
      "作品集是硬门槛：如果自学 1 个月还做不出一个能讲的完整案例，带导师 1v1 改稿的作品集班值得考虑；只教软件操作的不值得。",
  },
];

const FALLBACK: Track = {
  key: "general",
  keywords: [],
  linkedinKeywords: ["目标岗位 名称", "行业 + 岗位英文名"],
  whoToFind:
    "在 LinkedIn 搜「目标岗位 + 目标行业」，筛 2–8 年、就在目标公司的人；每家找 2 个，一共找 10 个，比群发 100 条有效。",
  message:
    "您好，我在从 XX 转到 XX，看到您在目标岗位做了几年。我最近在补 XX（一句话说明你做了什么），想请教一个具体问题：这个岗位新人最容易低估的能力是什么？",
  learn: [
    {
      platform: "Coursera / Udemy",
      name: "目标岗位关键词搜索评分最高的一门入门课",
      time: "10 小时以内",
      note: "只学一门，学完产出一个可展示的小成果。",
    },
    {
      platform: "B 站",
      name: "目标岗位的实操合集",
      time: "每周 3 小时",
      note: "挑近两年、有具体案例的视频，跳过纯概念讲解。",
    },
  ],
  bootcamp:
    "只有在「自学两周仍卡在同一处」或「岗位硬性要求项目/证书」时才考虑报班；先确认能看到往期学员作品、有 1v1 反馈、退款条款清晰，再谈价格。",
};

function pickTrack(directions: string[], skills: string[], targetRole: string): Track {
  const haystack = [...directions, ...skills, targetRole].join(" ").toLowerCase();
  let best: { track: Track; score: number } | null = null;
  for (const track of TRACKS) {
    const score = track.keywords.reduce(
      (acc, kw) => (haystack.includes(kw.toLowerCase()) ? acc + 1 : acc),
      0
    );
    if (score > 0 && (!best || score > best.score)) best = { track, score };
  }
  return best?.track ?? FALLBACK;
}

export default function ReportResources({
  directions,
  skills,
  targetRole,
  isEn,
}: {
  directions: string[];
  skills: string[];
  targetRole: string;
  isEn: boolean;
}) {
  const track = pickTrack(directions, skills, targetRole);
  const direction = directions[0] || targetRole || (isEn ? "your target role" : "你的目标岗位");
  const gap = skills[0] || (isEn ? "the first skill gap above" : "上面提到的第一项差距");

  return (
    <section className="mt-6 rounded-2xl border border-border bg-white px-5 py-5 sm:px-6">
      <h2 className="text-base font-semibold text-foreground">
        {isEn ? "What to do next" : "接下来可以做什么"}
      </h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        {isEn
          ? `For “${direction}”, starting from “${gap}” — three things you can act on this week.`
          : `针对「${direction}」，先从「${gap}」补起：下面三件事这周就能开始。`}
      </p>

      <div className="mt-5 space-y-5">
        <div>
          <h3 className="text-sm font-medium text-foreground">{isEn ? "People" : "人脉"}</h3>
          <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
            {isEn
              ? `Search LinkedIn for: ${track.linkedinKeywords.join(" / ")}. ${track.whoToFind}`
              : `在 LinkedIn 搜「${track.linkedinKeywords.join("」「")}」。${track.whoToFind}`}
          </p>
          <blockquote className="mt-2 rounded-xl bg-muted/60 px-3.5 py-3 text-xs leading-6 text-foreground">
            {isEn ? "Message template: " : "可以直接改的消息："}
            <span className="text-muted-foreground">{track.message}</span>
          </blockquote>
        </div>

        <div>
          <h3 className="text-sm font-medium text-foreground">{isEn ? "Learning" : "学习"}</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {isEn
              ? "In this order — finish one before starting the next."
              : "按顺序来，看完一门再开下一门。"}
          </p>
          <ol className="mt-2 space-y-2">
            {track.learn.map((item, idx) => (
              <li key={item.name} className="flex gap-2.5 text-xs leading-5">
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[10px] text-muted-foreground">
                  {idx + 1}
                </span>
                <span>
                  <span className="font-medium text-foreground">
                    {item.platform} · {item.name}
                  </span>
                  <span className="text-muted-foreground">（{item.time}）</span>
                  <span className="mt-0.5 block text-muted-foreground">{item.note}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div>
          <h3 className="text-sm font-medium text-foreground">
            {isEn ? "Paid programs" : "要不要报班"}
          </h3>
          <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{track.bootcamp}</p>
          <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
            {isEn
              ? "Before paying, ask for: past students' work, how feedback is given, the refund policy, and 3 recent placement examples."
              : "交钱前先要三样东西：往期学员作品、反馈是怎么给的（1v1 还是群答疑）、退款条款；再问一句「上期的就业去向能给我 3 个吗」。"}
          </p>
        </div>
      </div>
    </section>
  );
}
