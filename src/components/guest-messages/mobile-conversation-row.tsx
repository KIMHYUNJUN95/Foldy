"use client";

import { memo } from "react";
import { ConversationRowBody } from "./gm-parts";

// 실시간 변경을 합칠 때 그대로인 줄은 건너뛴다. 시각·검색 결과·언어가 바뀌면 다시 그린다.
export const MobileConversationRow = memo(ConversationRowBody);
