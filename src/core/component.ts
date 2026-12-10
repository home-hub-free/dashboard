import { Bind } from 'bindrjs';

export abstract class Component<Value extends object> {
  private _bind?: Value;

  abstract mount(): void;

  /** Subclass unmounts MUST end with `super.unmount()`: dropping `_bind` releases
   * the Bind (and its handler references to the detached DOM) and makes the
   * `mounted` guards in async callbacks actually trip after a view unmounts. */
  unmount(): void {
    this._bind = undefined;
  }

  get bind(): Value {
    if (!this._bind) throw new Error(`${this.constructor.name}.mount() has not been called`);
    return this._bind;
  }

  get mounted(): boolean {
    return !!this._bind;
  }

  protected createBind(options: ConstructorParameters<typeof Bind<Value>>[0]): Value {
    const container = document.getElementById(options.id);
    if (container) container.innerHTML = '';
    this._bind = new Bind<Value>(options).bind;
    return this._bind;
  }
}
