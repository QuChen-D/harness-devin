window.__ModuleLoader__.load({
  id: 'harness-devin',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useCallback } = React;

    const CSS = `
      .hd-wrap { display:inline-flex; align-items:center; }
      .hd-btn { display:inline-flex; align-items:center; gap:4px; border:1px solid var(--dsw-alias-border-l1,#e6e7eb); background:var(--dsw-alias-bg-layer-1,#fff); color:var(--dsw-alias-label-secondary,#6b7280); border-radius:6px; padding:1px 8px; font:inherit; font-size:12px; line-height:20px; cursor:pointer; white-space:nowrap; }
      .hd-btn:hover { border-color:var(--dsw-alias-border-l2,#c9ccd3); color:var(--dsw-alias-label-primary,#17181a); }
      .hd-btn.busy { opacity:.6; cursor:default; }
      .hd-btn.done { color:var(--dsw-alias-brand-primary,#2563eb); border-color:currentColor; }
      .hd-btn.error { color:var(--dsw-alias-state-error-primary,#dc2626); border-color:currentColor; }
    `;

    async function api(method, args) {
      const res = await fetch('/harness-devin/api', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, args: args || {} })
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '请求失败');
      return data.result;
    }

    /** 助手消息旁的动作：把这条交给 Devin。 */
    function DevinAction(props) {
      const sessionId = props && props.sessionId ? props.sessionId : '';
      const messageId = props && props.messageId ? props.messageId : '';
      const [state, setState] = useState('idle');
      const [error, setError] = useState('');

      const click = useCallback(event => {
        if (event && event.stopPropagation) event.stopPropagation();
        if (state === 'busy') return;
        setState('busy');
        setError('');
        api('handoff', { sessionId, messageId })
          .then(() => {
            setState('done');
            setTimeout(() => setState('idle'), 4000);
          })
          .catch(err => {
            setState('error');
            setError(err && err.message ? err.message : '发送失败');
            setTimeout(() => setState('idle'), 6000);
          });
      }, [sessionId, messageId, state]);

      const label = state === 'busy' ? '发送中…'
        : state === 'done' ? '已发'
          : state === 'error' ? '失败'
            : '⇄ Devin';

      return h('span', { className: 'hd-wrap' },
        h('style', null, CSS),
        h('button', {
          type: 'button',
          className: 'hd-btn' + (state !== 'idle' ? ' ' + state : ''),
          title: error || '把这条交给 Devin 执行',
          onClick: click
        }, label)
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'harness-devin',
          order: 22,
          label: '⇄ Devin'
        }, DevinAction));
      }
    };
  }
});
