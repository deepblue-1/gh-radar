import { beforeEach } from "vitest";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import supertest from "supertest";

// Node 19+ 는 globalAgent 의 keepAlive 를 기본 true 로 켠다. supertest 의
// `request(app)` 은 요청마다 임시 서버를 새로 bind/close 하는데, 풀에 남은
// keep-alive 소켓이 이미 닫힌 서버를 가리키면 다음 요청이 `read ECONNRESET`
// 으로 죽는다 (워크스페이스 병렬 실행처럼 CPU 가 포화될 때 특히 잦다).
// 테스트 클라이언트는 커넥션 재사용 이득이 없으므로 끈다.
http.globalAgent.keepAlive = false;
https.globalAgent.keepAlive = false;

// supertest 의 `request(app)` 은 `app.listen(0)`(주소 없음 = 모든 주소 `::`)으로 열고 `127.0.0.1:<port>` 로 붙는다. macOS 는
// 모든 주소 바인드가 다른 프로그램의 `127.0.0.1:<같은 포트>` 바인드와 같은 포트를 나눠 갖게 두고, 127.0.0.1 로 오는 연결은 더
// 구체적인 쪽(그 프로그램)으로 간다. 이 맥에는 Cursor · Notion · OrbStack 등이 임시 포트 구간(49152 ~)의 127.0.0.1 에 늘 떠 있어,
// 시험 요청이 가끔 엉뚱한 프로그램에 닿아 404 · `read ECONNRESET` 으로 흔들렸다(2026-12-04 배포 전 게이트 — admin-pnl 404 · 정산
// ECONNRESET · 돌릴 때마다 다른 라우트 시험). 시험 쪽 연결 주소만 `[::1]` 로 바꾼다 — 모든 주소(듀얼 스택) 서버는 ::1 을 받고,
// 127.0.0.1 에만 떠 있는 다른 프로그램은 ::1 로 오는 연결을 받지 않는다. (서버를 127.0.0.1 로 열면 주소 조회가 비동기라
// supertest 가 `address()` 를 바로 읽다 null 로 깨진다 — 그래서 바인드는 그대로 둔다.)
//
// IN-54 — supertest 비공개 메서드(`Test.prototype.serverAddress`)를 덮어쓰므로, 버전이 바뀌어 메서드가 없어지면 조용히 원래 동작
// (흔들림)으로 돌아가지 않게 시험 시작 때 바로 실패시킨다. `::1` 이 없는 환경(IPv6 를 끈 컨테이너 등)에서는 바꾸지 않고 원래
// 주소(127.0.0.1)로 붙는다 — 그 환경에는 이 맥의 포트 나눠 갖기 문제도 없다.
const SupertestTest = (supertest as unknown as { Test?: { prototype?: { serverAddress?: unknown } } }).Test;
const originalServerAddress = SupertestTest?.prototype?.serverAddress;
if (typeof originalServerAddress !== "function") {
  throw new Error(
    "server/tests/setup.ts: supertest 의 Test.prototype.serverAddress 가 없어요 — supertest 버전이 바뀌었으면 이 IPv6 루프백 패치를 새 API 에 맞춰 고쳐 주세요(macOS 포트 나눠 갖기 흔들림 방지)",
  );
}
const hasIpv6Loopback = Object.values(os.networkInterfaces()).some((list) =>
  (list ?? []).some((a) => a.internal && a.family === "IPv6" && a.address === "::1"),
);
if (hasIpv6Loopback) {
  const serverAddress = originalServerAddress as (this: unknown, app: http.Server, path: string) => string;
  SupertestTest!.prototype!.serverAddress = function serverAddressV6(this: unknown, app: http.Server, path: string): string {
    return serverAddress.call(this, app, path).replace("://127.0.0.1:", "://[::1]:");
  };
}

beforeEach(() => {
  process.env.SUPABASE_URL = "http://localhost:54321";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
  process.env.CORS_ALLOWED_ORIGINS =
    "http://localhost:3000,/^https:\\/\\/gh-radar-.*\\.vercel\\.app$/";
  process.env.NODE_ENV = "test";
  // Phase 09.1 — Kiwoom config (D-17/D-19). loadConfig() get() 가 throw 회피.
  process.env.KIWOOM_APPKEY = "test-kiwoom-appkey";
  process.env.KIWOOM_SECRETKEY = "test-kiwoom-secretkey";
});
