// 저장을 시작한 뒤 새 입력이나 다른 저장이 없을 때만 빈 폼을 되살린다.
// 비제어 입력이라 React 렌더를 기다리지 않고 입력 이벤트에서 즉시 갱신한다.
export class InlineRecovery {
  private revision = 0;

  changed() {
    this.revision++;
  }

  afterReset() {
    const ticket = ++this.revision;
    return () => this.revision === ticket;
  }
}
