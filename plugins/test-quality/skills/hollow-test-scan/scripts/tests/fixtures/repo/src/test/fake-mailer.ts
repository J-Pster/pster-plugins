export class FakeMailer {
  sent: unknown[] = [];
  async send(message: unknown) {
    this.sent.push(message);
  }
}
