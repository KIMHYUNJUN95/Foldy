// 게스트 메시지 입력창 검사에서 실제 전송 및 외부 요청을 차단한다.
export const mocks = {
  "@/components/providers/session-provider":'export const useSession=()=>({session:{organization:{id:window.org||"local"},user:{id:window.writer||"writer"}}})',
  "next/link": 'export default "a"',
  "@/actions/guest-messages": `
    export const translateGuestMessage=window.unexpected, prepareGuestReplyPhotoUpload=window.unexpected;
    export const previewReplyTranslation=async()=>({ok:true,text:"Translation",language:"en"});
  `,
  "@/lib/haptics":"export const haptic=()=>{}",
  "@/components/shared/building-names":"export const useBuildingName=()=>{}, useRoomPlaceLabel=()=>{}",
  "@/components/admin/shared/adm-dropdown":"export const AdmDropdown=()=>null",
  "@/components/shared/guest-local-time":"export const GuestNightNotice=()=>null",
  "@/components/shell/split-list":"export const useIsTablet=()=>innerWidth>=1000",
};
for (const [name,code] of Object.entries({
  "guest-writes":"export const guestWrites=new Proxy({},{get:()=>window.unexpected})",
  "reply-send":"export const composerShowsQueuedToast=()=>false",
  "composer-inserts":"export const InsertTools=()=>null",
  "task-create":"export const TaskLinkLine=()=>null",
  "ai-assist":`export const AssistFieldLayer=()=>null, AssistLine=()=>null,
    useReplyAssist=()=>({state:{kind:window.ai?"draft":"idle"},fadeKey:0,discard:()=>{}})`,
  "ai-state":"export const SourceChipsRow=()=>null, SourceFoot=()=>null",
  "gm-common":"export const GmConfirm=()=>null, errorText=()=>''",
  "message-body-view":"export const MessageBodyView=()=>null",
  "reply-photo-parts":"export const PhotoAddButton=()=>null,ReplyPhotoStrip=()=>null,SentPhotoGroup=()=>null",
  "use-reply-photos":"export const useReplyPhotos=()=>({items:[],max:5,compressing:false})",
})) mocks["@/components/guest-messages/"+name]=code;
