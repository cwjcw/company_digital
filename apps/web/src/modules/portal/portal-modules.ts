export type PortalModule = {
  id: "cockpit" | "project-task" | "planning" | "finance" | "data" | "marketing" | "hr" | "workflow" | "abnormal-expense" | "rd" | "knowledge" | "system" | "profile";
  title: string;
  englishTitle: string;
  description: string;
  features: string[];
  path: string;
  tone: string;
};
export type PortalModuleId = PortalModule["id"];

export const portalModules: PortalModule[] = [
  {
    id: "cockpit", title: "公司驾驶舱", englishTitle: "COMPANY COCKPIT",
    description: "聚合经营与交付关键指标，快速掌握公司运行状态。",
    features: ["销售接单汇总大屏", "经营指标"], path: "/sales-summary-dashboard", tone: "indigo"
  },
  {
    id: "project-task", title: "项目与任务", englishTitle: "PROJECTS & TASKS",
    description: "统一管理重点督办项目、责任任务、进展闭环与交付表现。",
    features: ["项目管理大屏", "员工待办", "任务督办"], path: "/project-task/supervision/project-dashboard", tone: "orange"
  },
  {
    id: "planning", title: "PMC中心", englishTitle: "PMC CENTER",
    description: "统一管理主计划、生产执行与设备运行。",
    features: ["主计划系统", "集团设备大屏", "设备管理"], path: "/master-plan-system/mps-erp-orders", tone: "teal"
  },
  {
    id: "data", title: "数据中心", englishTitle: "DATA CENTER",
    description: "集中管理订单与入库基础业务数据，为计划与分析提供统一来源。",
    features: ["订单表", "入库表", "出库表", "销货表"], path: "/data-center/sales-orders", tone: "cyan"
  },
  {id:"finance",title:"财务中心",englishTitle:"FINANCE CENTER",description:"维护财务基础资料与客户分类。",features:["基础数据","客户对应表"],path:"/finance",tone:"cyan"},
  {
    id: "marketing", title: "营销中心", englishTitle: "MARKETING CENTER",
    description: "维护业务客户归属并安排未来两周订单优先级。",
    features: ["业务客户对应", "订单排期"], path: "/marketing/business-customers", tone: "rose"
  },
  {
    id: "hr", title: "人力资源", englishTitle: "HUMAN RESOURCES",
    description: "按人力资源六大模块组织员工全生命周期业务与文件。",
    features: ["六大模块", "离职人员检查"], path: "/hr/employee-relations/departure-check", tone: "teal"
  },
  {
    id: "workflow", title: "流程审批", englishTitle: "WORKFLOW",
    description: "承载公司业务需求、审批流转与开发过程协同。",
    features: ["需求提报与审批", "审批流程配置"], path: "/development-requests", tone: "orange"
  },
  { id: "abnormal-expense", title: "异常费用", englishTitle: "ABNORMAL EXPENSES", description: "处理额外运杂费、责任核实及审批，统一维护相关基础规则。", features: ["额外运杂费", "基础表格"], path: "/abnormal-expense/extra-logistics", tone: "rose" },
  { id: "knowledge", title: "知识库", englishTitle: "KNOWLEDGE BASE", description: "统一沉淀公司制度、流程、规范与业务知识。", features: ["分类浏览", "知识搜索", "在线阅读"], path: "/knowledge", tone: "teal" },
  { id: "rd", title: "研发中心", englishTitle: "R&D CENTER", description: "统一管理 E10 物料资料与一物多码辅助检测。", features: ["物料数据", "一物多码检测"], path: "/rd/items", tone: "violet" },
  {
    id: "system", title: "系统管理", englishTitle: "SYSTEM ADMIN",
    description: "维护基础资料、系统审计、用户角色与接口账户。",
    features: ["员工与部门", "角色权限", "系统审计"], path: "/users", tone: "blue"
  },
  {
    id: "profile", title: "个人中心", englishTitle: "MY WORKSPACE",
    description: "查看个人账户信息，维护登录密码与个人安全设置。",
    features: ["账户资料", "安全设置"], path: "/profile", tone: "violet"
  }
];
