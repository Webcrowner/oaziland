import { enrollInTraining, isAwaitingPayment, listTrainings, type TrainingEnrollmentItem } from "../api";

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(async () => "token-123") }));

const fetchMock = jest.fn();
(globalThis as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;

const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => fetchMock.mockReset());

describe("training API client", () => {
  it("sends the Mobile Money number when enrolling in a paid course, with the signed-in token", async () => {
    fetchMock.mockResolvedValue(reply(202, { id: "e1", status: "PAYMENT_PENDING" }));
    const enrollment = await enrollInTraining("p1", "+237677112233");
    expect(enrollment.status).toBe("PAYMENT_PENDING");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/api/trainings/p1/enroll/");
    expect(JSON.parse(init.body)).toEqual({ phone_number: "+237677112233" });
    expect(init.headers.Authorization).toBe("Bearer token-123");
  });

  it("enrolls in a free course with an empty body", async () => {
    fetchMock.mockResolvedValue(reply(201, { id: "e2", status: "ENROLLED" }));
    await enrollInTraining("p2");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({});
  });

  it("raises the server's reason and status when enrolling is refused", async () => {
    fetchMock.mockResolvedValue(reply(409, { detail: "This student is already enrolled in this program." }));
    await expect(enrollInTraining("p1")).rejects.toMatchObject({ message: "This student is already enrolled in this program.", status: 409 });
  });

  it("filters the catalogue by search text and free courses", async () => {
    fetchMock.mockResolvedValue(reply(200, { count: 0, results: [] }));
    await listTrainings({ q: "  lease ", free: true });
    expect(fetchMock.mock.calls[0][0]).toContain("q=lease");
    expect(fetchMock.mock.calls[0][0]).toContain("free=true");
    await listTrainings();
    expect(fetchMock.mock.calls[1][0]).not.toContain("free=");
  });

  it("treats only a payment still waiting on the phone as awaiting approval", () => {
    const base = { id: "e", program: "p", certificate_code: null } as const;
    const waiting: TrainingEnrollmentItem = { ...base, status: "PAYMENT_PENDING", payment: { status: "PENDING", amount_xaf: "5000" } };
    expect(isAwaitingPayment(waiting)).toBe(true);
    expect(isAwaitingPayment({ ...waiting, payment: { status: "EXPIRED", amount_xaf: "5000" } })).toBe(false);
    expect(isAwaitingPayment({ ...waiting, status: "ENROLLED" })).toBe(false);
  });
});
