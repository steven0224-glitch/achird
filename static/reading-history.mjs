export class ReadingHistory {
  constructor() { this.back = []; this.forward = []; }
  record(position) {
    if (!position) return;
    const last = this.back.at(-1);
    if (!last || last.id !== position.id || Math.abs(last.r - position.r) > .0001) this.back.push(position);
    if (this.back.length > 100) this.back.shift();
    this.forward = [];
  }
  move(direction, current) {
    const from = direction < 0 ? this.back : this.forward;
    const to = direction < 0 ? this.forward : this.back;
    if (!from.length) return null;
    if (current) to.push(current);
    return from.pop();
  }
}
