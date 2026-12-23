"""Versioned questioning intentions. These guides describe questions, never candidate ratings."""

from dataclasses import dataclass
from enum import StrEnum

VERSION = "v1"


@dataclass(frozen=True)
class Guide:
    group: str
    label: str
    definition: str
    listen_for: str
    follow_up_guidance: str


class QuestionType(StrEnum):
    KNOWLEDGE = "knowledge"
    PROJECT = "project"
    BEHAVIORAL = "behavioral"
    SITUATIONAL = "situational"
    CASE = "case"
    MOTIVATION = "motivation"


TYPES: dict[QuestionType, Guide] = {
    QuestionType.KNOWLEDGE: Guide(
        "strategy",
        "专业知识",
        "解释专业概念及其应用",
        "原理、适用条件与易混淆处",
        "换一个使用条件，请对方解释边界或反例。",
    ),
    QuestionType.PROJECT: Guide(
        "strategy",
        "项目经历",
        "还原一个实际做过的项目",
        "本人做法、已有基础与效果",
        "沿一个具体步骤追问选择、失败或验证。",
    ),
    QuestionType.BEHAVIORAL: Guide(
        "strategy",
        "行为面试",
        "了解过去一次具体行为",
        "情境、任务、行动和结果",
        "从笼统态度追到一次行动，不强求叙述顺序。",
    ),
    QuestionType.SITUATIONAL: Guide(
        "strategy",
        "情境假设",
        "了解给定条件下的思路",
        "补充信息与优先顺序",
        "改变一个约束问取舍，核实过去行为时另要实例。",
    ),
    QuestionType.CASE: Guide(
        "strategy",
        "案例分析",
        "口头拆解一个具体问题",
        "假设、拆分和验证步骤",
        "补充一个条件，请对方说明怎样检验假设。",
    ),
    QuestionType.MOTIVATION: Guide(
        "strategy",
        "求职动机",
        "了解对岗位和工作的期待",
        "个人目标、工作内容与支持预期",
        "请对方具体说明期望，不从反问推断性格。",
    ),
}


class Tag(StrEnum):
    PERSONAL_CONTRIBUTION = "personal_contribution"
    PROBLEM_DEFINITION = "problem_definition"
    CONCEPT_UNDERSTANDING = "concept_understanding"
    IMPLEMENTATION = "implementation"
    DECISION_RATIONALE = "decision_rationale"
    FAILURE_ANALYSIS = "failure_analysis"
    METRIC_DEFINITION = "metric_definition"
    OUTCOME_VALIDATION = "outcome_validation"
    INITIATIVE = "initiative"
    USER_ORIENTATION = "user_orientation"
    COLLABORATION = "collaboration"
    INFLUENCE = "influence"
    ACCOUNTABILITY = "accountability"
    CONTINUOUS_IMPROVEMENT = "continuous_improvement"
    RESILIENCE = "resilience"
    REFLECTION_LEARNING = "reflection_learning"
    ROLE_MOTIVATION = "role_motivation"
    WORK_EXPECTATIONS = "work_expectations"


TAGS: dict[Tag, Guide] = {
    Tag.PERSONAL_CONTRIBUTION: Guide(
        "professional",
        "个人贡献",
        "区分本人、团队和已有成果",
        "谁负责哪一步、谁作决定",
        "请对方指出亲手完成的部分，避免把复用等同于能力不足。",
    ),
    Tag.PROBLEM_DEFINITION: Guide(
        "professional",
        "问题识别",
        "了解如何确定值得解决的问题",
        "目标、线索与关键矛盾",
        "追问哪条信息改变了最初的问题判断。",
    ),
    Tag.CONCEPT_UNDERSTANDING: Guide(
        "professional",
        "原理理解",
        "了解专业概念如何起作用",
        "机制、假设和适用边界",
        "请用一个具体例子解释何时不适用。",
    ),
    Tag.IMPLEMENTATION: Guide(
        "professional",
        "实现细节",
        "还原方案如何落地",
        "输入、关键步骤与输出",
        "挑一个步骤，请对方走一遍具体处理过程。",
    ),
    Tag.DECISION_RATIONALE: Guide(
        "professional",
        "决策依据",
        "了解如何在约束下选择",
        "备选、排序标准与代价",
        "问为什么选择这一版，以及放弃了什么。",
    ),
    Tag.FAILURE_ANALYSIS: Guide(
        "professional",
        "失效分析",
        "识别方案出错的条件和原因",
        "异常现象、触发条件与定位过程",
        "请对方还原一次错误是如何发生和被发现的。",
    ),
    Tag.METRIC_DEFINITION: Guide(
        "professional",
        "指标口径",
        "弄清数字怎样得来",
        "样本、分母、基线、周期与评判人",
        "挑一个不清楚的统计条件请对方说明。",
    ),
    Tag.OUTCOME_VALIDATION: Guide(
        "professional",
        "效果验证",
        "了解结果能否被核对和归因",
        "对照、实际使用、变化持续时间",
        "追问如何确认效果，以及还有哪些可能解释。",
    ),
    Tag.INITIATIVE: Guide(
        "behavior",
        "主动性",
        "了解行动由谁发起",
        "最先发现问题的人和第一步动作",
        "请举一次尚未安排任务时自行推动的经历。",
    ),
    Tag.USER_ORIENTATION: Guide(
        "behavior",
        "用户意识",
        "了解实际使用者的需求如何影响工作",
        "接触对象、反馈原意与方案变化",
        "追问一条具体反馈怎样改变了做法。",
    ),
    Tag.COLLABORATION: Guide(
        "behavior",
        "协作沟通",
        "了解各方如何一起工作",
        "信息交换、分工与协调过程",
        "请还原一次如何了解对方的困难并协调行动。",
    ),
    Tag.INFLUENCE: Guide(
        "behavior",
        "影响力",
        "了解怎样促成他人改变想法或行动",
        "原有分歧、沟通方式与对方反应",
        "询问提出不同建议时对方怎样回应。",
    ),
    Tag.ACCOUNTABILITY: Guide(
        "behavior",
        "责任承担",
        "了解发现偏差后如何告知并跟进",
        "发现者、沟通对象、补救与后续",
        "追问当时向谁说明、本人做了什么补救。",
    ),
    Tag.CONTINUOUS_IMPROVEMENT: Guide(
        "behavior",
        "持续改进",
        "了解如何提高质量或效率",
        "原有目标、改动和后续迭代",
        "请举一个达到原目标后继续改进的例子。",
    ),
    Tag.RESILIENCE: Guide(
        "behavior",
        "困难应对",
        "了解遇到阻碍时采取的行动",
        "具体压力、调整和进展",
        "从自我评价追到一次受阻时的处理经过。",
    ),
    Tag.REFLECTION_LEARNING: Guide(
        "behavior",
        "反思学习",
        "了解怎样把经验用于后续工作",
        "发现的不足、学到的做法与后续改变",
        "区分已做的改变和假设重做时的计划。",
    ),
    Tag.ROLE_MOTIVATION: Guide(
        "motivation",
        "岗位动机",
        "了解岗位内容与个人目标的关系",
        "日常工作理解、兴趣和发展方向",
        "请说明哪项具体工作最吸引自己及原因。",
    ),
    Tag.WORK_EXPECTATIONS: Guide(
        "motivation",
        "工作预期",
        "澄清期望的工作方式和条件",
        "入职支持、决策方式与协作环境",
        "请具体说明希望得到的支持与希望自主处理的事。",
    ),
}
