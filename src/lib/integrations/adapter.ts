/**
 * 공용 연동 어댑터 모양(PMS 0-C-1). 공급자마다 connect · refresh · sync · write 네 자리.
 * 0-C-1 은 Beds24 의 connect · refresh 만 구현한다 — sync · write 는 0-C-2 자리이고, 지금 env 경로를 감싸지 않는다.
 */

export class IntegrationNotImplementedError extends Error {
  constructor(provider: string, operation: string) {
    super(`${provider}.${operation} is not implemented yet`);
    this.name = "IntegrationNotImplementedError";
  }
}

/** 연결 가리키기 — 연결 id 만으로는 부르지 않는다. 회사 id 를 같이 받아 저장소가 둘 다로 거른다(다른 회사 줄 차단). */
export type IntegrationRef = { organizationId: string; integrationId: string };

export interface IntegrationAdapter<ConnectInput, ConnectResult, RefreshResult> {
  readonly provider: string;
  connect(input: ConnectInput): Promise<ConnectResult>;
  refresh(ref: IntegrationRef): Promise<RefreshResult>;
  /** 0-C-2 자리 — 부르면 IntegrationNotImplementedError. */
  sync(ref: IntegrationRef): Promise<never>;
  /** 0-C-2 자리 — 부르면 IntegrationNotImplementedError. */
  write(ref: IntegrationRef, payload: unknown): Promise<never>;
}
