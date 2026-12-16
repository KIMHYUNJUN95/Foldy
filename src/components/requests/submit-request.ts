import { unstable_rethrow } from "next/navigation";

/** 서버 액션의 이동은 Next에 맡기고, 전송 실패 시 입력과 사진·요청 ID를 그대로 둔다. */
export async function submitRequest(
  action: (form: FormData) => Promise<unknown>,
  form: FormData,
  onFailure: (submitted: FormData) => void,
) {
  try {
    await action(form);
  } catch (error) {
    unstable_rethrow(error);
    onFailure(form);
  }
}
