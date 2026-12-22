package com.harutokyo.foldy;

import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.BaseInputConnection;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputConnectionWrapper;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.TextView;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsAnimationCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.WebViewListener;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;
import java.util.function.Predicate;

/** 입력과 키보드만 담당한다. 권한, 번역, 발송은 웹의 기존 경로에서 다시 확인한다. */
@CapacitorPlugin(name = "NativeReply")
public final class NativeReplyPlugin extends Plugin {
    private Editor active;
    private final WebViewListener navigation = new WebViewListener() {
        @Override public void onPageStarted(WebView view) {
            if (active != null) active.abort();
        }
    };

    private String trustedPath() {
        String url = bridge.getWebView().getUrl();
        String server = bridge.getServerUrl();
        if (url == null || server == null) return null;
        Uri page = Uri.parse(url);
        Uri origin = Uri.parse(server);
        String path = page.getEncodedPath();
        boolean localDebug = "com.harutokyo.foldy.debug".equals(getContext().getPackageName())
            && "http://127.0.0.1:3000".equals(server);
        if ((!localDebug && !"https".equals(page.getScheme())) || !origin.getScheme().equals(page.getScheme())
            || page.getHost() == null || !page.getHost().equalsIgnoreCase(origin.getHost())
            || page.getPort() != origin.getPort() || page.getUserInfo() != null
            || path == null || !path.matches("/mobile/messages/[a-zA-Z0-9_-]+/?")
            || path.matches("/mobile/messages/candidates/?")) return null;
        return path;
    }

    @PluginMethod
    public void edit(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            String path = trustedPath();
            String id = call.getString("id", "");
            if (path == null || id.isEmpty() || active != null || getActivity().isFinishing()
                || getActivity().isDestroyed() || !getActivity().hasWindowFocus()) {
                call.reject("Native reply unavailable");
                return;
            }
            try {
                active = new Editor(call, id, path);
                bridge.addWebViewListener(navigation);
                active.show();
            } catch (RuntimeException unavailable) {
                if (active != null) active.abort();
                else call.reject("Native reply unavailable");
            }
        });
    }

    @PluginMethod
    public void dismiss(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (active != null && active.id.equals(call.getString("id"))) active.finish(false);
            call.resolve();
        });
    }

    @Override protected void handleOnPause() {
        if (active != null) active.finish(false);
    }

    @Override protected void handleOnDestroy() {
        if (active != null) active.abort();
    }

    private int dp(int value) {
        return Math.round(value * getContext().getResources().getDisplayMetrics().density);
    }

    // IME가 같은 메인 루프에서 글자와 조합 범위를 함께 바꿔도 마지막 상태만 읽는다.
    static final class Update implements Runnable {
        private final Runnable action;
        private boolean pending;

        Update(Runnable action) { this.action = action; }

        void schedule(Predicate<Runnable> post) {
            if (!pending) pending = post.test(this);
        }

        void cancel(Predicate<Runnable> remove) {
            if (pending) remove.test(this);
            pending = false;
        }

        @Override public void run() {
            if (!pending) return;
            pending = false;
            action.run();
        }
    }

    private final class Editor {
        final PluginCall call;
        final String id;
        final String path;
        final Dialog dialog = new Dialog(getActivity(), android.R.style.Theme_Translucent_NoTitleBar);
        final EditText field = new EditText(dialog.getContext()) {
            @Override public InputConnection onCreateInputConnection(EditorInfo info) {
                InputConnection base = super.onCreateInputConnection(info);
                if (base == null) return null;
                return new InputConnectionWrapper(base, false) {
                    // 자동 교정은 글자 변경 없이도 조합 범위를 만들 수 있다.
                    @Override public boolean setComposingRegion(int start, int end) {
                        boolean result = super.setComposingRegion(start, end);
                        scheduleChange();
                        return result;
                    }
                    @Override public boolean finishComposingText() {
                        boolean result = super.finishComposingText();
                        scheduleChange();
                        return result;
                    }
                };
            }
        };
        final Update update = new Update(this::changed);
        final Predicate<Runnable> postUpdate = field::post;

        void scheduleChange() {
            if (active == this) update.schedule(postUpdate);
        }

        final Button send = new Button(dialog.getContext());
        final LinearLayout panel = new LinearLayout(dialog.getContext());
        final LinearLayout bar = new LinearLayout(dialog.getContext());
        String previous;
        boolean imeSeen;
        int animations;

        Editor(PluginCall call, String id, String path) {
            this.call = call;
            this.id = id;
            this.path = path;
            previous = call.getString("text", "");
        }

        boolean composing() {
            return BaseInputConnection.getComposingSpanStart(field.getText()) >= 0;
        }

        boolean allowed(String text) {
            return !composing() && call.getBoolean("canSend", false) && !text.trim().isEmpty()
                && text.codePointCount(0, text.length()) <= call.getInt("maxLength", 0);
        }

        JSObject payload(String text) {
            JSObject data = new JSObject();
            data.put("id", id);
            data.put("text", text);
            return data;
        }

        void changed() {
            if (active != this) return;
            if (!path.equals(trustedPath())) { abort(); return; }
            if (composing()) {
                send.setEnabled(false);
                send.setAlpha(0.45f);
                return;
            }
            String text = field.getText().toString();
            send.setEnabled(allowed(text));
            send.setAlpha(send.isEnabled() ? 1f : 0.45f);
            if (previous.equals(text)) return;
            previous = text;
            notifyListeners("change", payload(text));
        }

        void release() {
            active = null;
            update.cancel(field::removeCallbacks);
            // WebViewListener 호출 중에는 리스너 목록을 바꾸지 않는다.
            bridge.getWebView().post(() -> bridge.removeWebViewListener(navigation));
            dialog.dismiss();
        }

        void abort() {
            if (active != this) return;
            release();
            call.reject("Native reply closed");
        }

        void finish(boolean requested) {
            if (active != this) return;
            if (!path.equals(trustedPath())) { abort(); return; }
            String text = field.getText().toString();
            // 버튼 갱신 전에 누른 경우에도 조합 중인 글을 보내거나 편집기를 닫지 않는다.
            if (requested && !allowed(text)) {
                changed();
                return;
            }
            JSObject data = payload(text);
            data.put("send", requested);
            release();
            call.resolve(data);
        }

        void place(WindowInsetsCompat insets, boolean settled) {
            if (active != this) return;
            Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            int keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            panel.setTranslationY(-Math.max(safe.bottom, keyboard));
            if (!settled) return;
            boolean shown = insets.isVisible(WindowInsetsCompat.Type.ime());
            if (imeSeen && !shown) finish(false);
            imeSeen |= shown;
        }

        void show() {
            Window window = dialog.getWindow();
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setWindowAnimations(0);
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            WindowCompat.setDecorFitsSystemWindows(window, false);
            FrameLayout root = new FrameLayout(dialog.getContext());
            window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            root.setBackgroundColor(Color.TRANSPARENT);
            root.setOnClickListener(v -> finish(false));
            bar.setClickable(true);
            bar.setGravity(Gravity.CENTER_VERTICAL);
            bar.setBackgroundColor(Color.WHITE);
            bar.setPadding(dp(6), dp(8), dp(6), dp(8));
            Button done = new Button(dialog.getContext());
            done.setText(call.getString("doneLabel"));
            done.setOnClickListener(v -> finish(false));
            send.setText(call.getString("sendLabel"));
            send.setOnClickListener(v -> finish(true));
            for (Button button : new Button[]{done, send}) {
                button.setAllCaps(false);
                button.setTextColor(0xff6540cc);
                button.setMinWidth(dp(48));
                button.setMinimumWidth(dp(48));
                button.setMaxWidth(dp(96));
                button.setPadding(dp(6), 0, dp(6), 0);
                button.setBackgroundColor(Color.TRANSPARENT);
            }
            field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE |
                InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
            field.setImeOptions(EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
            field.setHintTextColor(0xff656070);
            field.setHint(call.getString("placeholder"));
            field.setSaveEnabled(false);
            field.setMinHeight(dp(48));
            field.setMaxLines(5);
            field.setTextSize(16);
            field.setTextColor(0xff22202a);
            field.setPadding(dp(12), dp(10), dp(12), dp(10));
            GradientDrawable background = new GradientDrawable();
            background.setColor(0xfff6f5fa);
            background.setCornerRadius(dp(16));
            field.setBackground(background);
            field.setText(previous);
            field.setSelection(previous.length());
            field.addTextChangedListener(new TextWatcher() {
                public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
                public void onTextChanged(CharSequence s, int start, int before, int count) {}
                public void afterTextChanged(Editable value) { scheduleChange(); }
            });
            changed();
            bar.addView(done);
            bar.addView(field, new LinearLayout.LayoutParams(0, -2, 1f));
            bar.addView(send);
            TextView title = new TextView(dialog.getContext());
            title.setText(call.getString("label"));
            title.setTextColor(0xff6540cc);
            title.setPadding(dp(16), dp(8), dp(16), 0);
            panel.setOrientation(LinearLayout.VERTICAL);
            panel.setBackgroundColor(Color.WHITE);
            panel.addView(title);
            panel.addView(bar);
            panel.setClickable(true);
            root.addView(panel, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
            ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
                Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                view.setPadding(safe.left, safe.top, safe.right, 0);
                if (animations == 0) place(insets, true);
                return insets;
            });
            ViewCompat.setWindowInsetsAnimationCallback(root,
                new WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_STOP) {
                    @Override public void onPrepare(WindowInsetsAnimationCompat animation) {
                        if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) animations++;
                    }
                    @Override public WindowInsetsCompat onProgress(WindowInsetsCompat insets,
                            List<WindowInsetsAnimationCompat> running) {
                        place(insets, false);
                        return insets;
                    }
                    @Override public void onEnd(WindowInsetsAnimationCompat animation) {
                        if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) == 0) return;
                        animations = Math.max(0, animations - 1);
                        WindowInsetsCompat end = ViewCompat.getRootWindowInsets(root);
                        if (animations == 0 && end != null) place(end, true);
                    }
                });
            dialog.setContentView(root);
            dialog.setOnCancelListener(d -> finish(false));
            dialog.show();
            field.requestFocus();
            field.post(() -> {
                if (active == this) WindowCompat.getInsetsController(window, field).show(WindowInsetsCompat.Type.ime());
            });
        }
    }
}
