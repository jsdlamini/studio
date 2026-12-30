import { beforeEach, describe, expect, it, vi } from "vitest";

const authMock = vi.hoisted(() => vi.fn());
const getUserRoleMock = vi.hoisted(() => vi.fn());
const listAssignedStaffGroupIdsMock = vi.hoisted(() => vi.fn());
const getAssessmentMock = vi.hoisted(() => vi.fn());
const getAssessmentForClassMock = vi.hoisted(() => vi.fn());
const saveAssessmentMock = vi.hoisted(() => vi.fn());
const saveAssessmentForClassMock = vi.hoisted(() => vi.fn());
const setMaxMarksMock = vi.hoisted(() => vi.fn());
const saveSchemeMock = vi.hoisted(() => vi.fn());

vi.mock("@clerk/nextjs/server", () => ({
  auth: authMock,
}));

vi.mock("@/lib/user-roles", () => ({
  getUserRole: getUserRoleMock,
  // The course's own lecturer, or an admin.
  isCourseTeacher: async (userId: string) => userId === "owner" || (await getUserRoleMock(userId)) === "admin",
}));

vi.mock("@/lib/groups-store", () => ({
  listAssignedStaffGroupIds: listAssignedStaffGroupIdsMock,
  getGroupCourseId: async () => 1,
}));

vi.mock("@/lib/assess-store", () => ({
  getAssessment: getAssessmentMock,
  getAssessmentForClass: getAssessmentForClassMock,
  saveAssessment: saveAssessmentMock,
  saveAssessmentForClass: saveAssessmentForClassMock,
  setMaxMarks: setMaxMarksMock,
  saveScheme: saveSchemeMock,
  readScheme: (v: unknown) => (v === "bad" ? null : v),
}));

import { GET, POST } from "./route";

const CLASS_ASSESS_GROUP = "__all__";

function getRequest(group: string, courseId?: number) {
  const qs = `group=${encodeURIComponent(group)}${courseId ? `&courseId=${courseId}` : ""}`;
  return new Request(`http://localhost:3000/api/groups/assess?${qs}`);
}

function postRequest(body: unknown) {
  return new Request("http://localhost:3000/api/groups/assess", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  authMock.mockResolvedValue({ userId: "u1" });
  getUserRoleMock.mockResolvedValue("assistant");
  listAssignedStaffGroupIdsMock.mockResolvedValue(new Set(["group-a"]));
  getAssessmentMock.mockResolvedValue({ students: [], items: [], marks: [] });
  getAssessmentForClassMock.mockResolvedValue({ students: [], items: [], marks: [] });
  saveAssessmentMock.mockResolvedValue({ ok: true });
  saveAssessmentForClassMock.mockResolvedValue({ ok: true });
  setMaxMarksMock.mockResolvedValue({ ok: true });
});

describe("assess route whole-class mode", () => {
  it("rejects whole-class GET for assistants (lecturer or admin only)", async () => {
    const res = await GET(getRequest(CLASS_ASSESS_GROUP, 1));
    expect(res.status).toBe(403);
    expect(getAssessmentForClassMock).not.toHaveBeenCalled();
  });

  it("serves whole-class GET for admins, scoped to a course", async () => {
    getUserRoleMock.mockResolvedValue("admin");
    const res = await GET(getRequest(CLASS_ASSESS_GROUP, 1));
    expect(res.status).toBe(200);
    expect(getAssessmentForClassMock).toHaveBeenCalledWith(1);
    expect(getAssessmentMock).not.toHaveBeenCalled();
  });

  it("requires a courseId for whole-class GET", async () => {
    getUserRoleMock.mockResolvedValue("admin");
    const res = await GET(getRequest(CLASS_ASSESS_GROUP));
    expect(res.status).toBe(400);
    expect(getAssessmentForClassMock).not.toHaveBeenCalled();
  });

  it("rejects whole-class POST for assistants (lecturer or admin only)", async () => {
    const marks = [{ itemId: 1001, studentId: "S001", score: 8 }];
    const res = await POST(postRequest({ groupId: CLASS_ASSESS_GROUP, courseId: 1, marks }));
    expect(res.status).toBe(403);
    expect(saveAssessmentForClassMock).not.toHaveBeenCalled();
    expect(saveAssessmentMock).not.toHaveBeenCalled();
  });

  it("saves whole-class marks through the class store for admins", async () => {
    getUserRoleMock.mockResolvedValue("admin");
    const marks = [{ itemId: 1001, studentId: "S001", score: 8 }];
    const res = await POST(postRequest({ groupId: CLASS_ASSESS_GROUP, courseId: 1, marks }));
    expect(res.status).toBe(200);
    expect(saveAssessmentForClassMock).toHaveBeenCalledWith(marks, 1);
    expect(saveAssessmentMock).not.toHaveBeenCalled();
  });
});

describe("assess route per-group scoping", () => {
  it("allows an assigned assistant to assess their group", async () => {
    const res = await GET(getRequest("group-a"));
    expect(res.status).toBe(200);
    expect(getAssessmentMock).toHaveBeenCalledWith("group-a");
  });

  it("rejects an assistant not assigned to the group", async () => {
    listAssignedStaffGroupIdsMock.mockResolvedValue(new Set(["group-b"]));
    const res = await GET(getRequest("group-a"));
    expect(res.status).toBe(403);
    expect(getAssessmentMock).not.toHaveBeenCalled();
  });

  it("lets the course's own lecturer mark all of its groups", async () => {
    authMock.mockResolvedValue({ userId: "owner" });
    expect((await GET(getRequest("group-a"))).status).toBe(200);
    expect((await GET(getRequest(CLASS_ASSESS_GROUP, 1))).status).toBe(200);
  });

  it("allows an admin to assess any group regardless of assignment", async () => {
    getUserRoleMock.mockResolvedValue("admin");
    listAssignedStaffGroupIdsMock.mockResolvedValue(new Set<string>());
    const res = await GET(getRequest("group-a"));
    expect(res.status).toBe(200);
    expect(getAssessmentMock).toHaveBeenCalledWith("group-a");
  });

  it("keeps per-group POST saving for an assigned assistant", async () => {
    const marks = [{ itemId: 11, studentId: "S001", score: 8 }];
    const res = await POST(postRequest({ groupId: "group-a", marks }));
    expect(res.status).toBe(200);
    expect(saveAssessmentMock).toHaveBeenCalledWith("group-a", marks);
    expect(saveAssessmentForClassMock).not.toHaveBeenCalled();
  });

  it("rejects per-group POST for an unassigned assistant", async () => {
    listAssignedStaffGroupIdsMock.mockResolvedValue(new Set(["group-b"]));
    const marks = [{ itemId: 11, studentId: "S001", score: 8 }];
    const res = await POST(postRequest({ groupId: "group-a", marks }));
    expect(res.status).toBe(403);
    expect(saveAssessmentMock).not.toHaveBeenCalled();
  });
});

describe("assess route checks", () => {
  it("passes on why a mark was refused", async () => {
    saveAssessmentMock.mockResolvedValue({ ok: false, error: "S001: 780 is above 100." });
    const res = await POST(postRequest({ groupId: "group-a", marks: [{ itemId: 11, studentId: "S001", score: 780 }] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "S001: 780 is above 100." });
  });

  it("refuses marks it can't read", async () => {
    for (const marks of [undefined, "x", [null], [{ itemId: 11, studentId: "S001", score: "7" }], [{ itemId: "11", studentId: "S001", score: 7 }]]) {
      expect((await POST(postRequest({ groupId: "group-a", marks }))).status).toBe(400);
    }
    expect(saveAssessmentMock).not.toHaveBeenCalled();
  });

  it("lets the lecturer, not an assistant, change what a test is out of", async () => {
    const body = { groupId: "group-a", itemId: 11, maxMarks: 40 };
    expect((await POST(postRequest(body))).status).toBe(403);
    expect((await (await GET(getRequest("group-a"))).json()).canSetUp).toBe(false);
    expect(setMaxMarksMock).not.toHaveBeenCalled();
    authMock.mockResolvedValue({ userId: "owner" });
    expect((await POST(postRequest(body))).status).toBe(200);
    expect((await (await GET(getRequest("group-a"))).json()).canSetUp).toBe(true);
    expect(setMaxMarksMock).toHaveBeenCalledWith({ courseId: 1, groupId: "group-a", itemId: 11 }, 40);
  });

  it("lets only the course's teacher and admins change the setup", async () => {
    const body = { groupId: "group-a", scheme: { version: 0 } };
    saveSchemeMock.mockResolvedValue({ ok: true });
    expect((await POST(postRequest(body))).status).toBe(403);
    getUserRoleMock.mockResolvedValue("user");
    expect((await POST(postRequest(body))).status).toBe(403);
    expect((await POST(postRequest({ ...body, groupId: CLASS_ASSESS_GROUP, courseId: 1 }))).status).toBe(403);
    expect(saveSchemeMock).not.toHaveBeenCalled();
    getUserRoleMock.mockResolvedValue("admin");
    expect((await POST(postRequest(body))).status).toBe(200);
    getUserRoleMock.mockResolvedValue("user");
    authMock.mockResolvedValue({ userId: "owner" });
    expect((await POST(postRequest(body))).status).toBe(200);
    expect(saveSchemeMock).toHaveBeenCalledWith(1, { version: 0 });
    expect((await POST(postRequest({ ...body, scheme: "bad" }))).status).toBe(400);
    saveSchemeMock.mockResolvedValue({ ok: false, error: "x", removing: { titles: ["Test 3"], marks: 4 } });
    const asked = await POST(postRequest(body));
    expect([asked.status, (await asked.json()).removing.marks]).toEqual([409, 4]);
  });
});
