/** 预设头像库（已裁掉原图右下角水印），教练可在资料页一键选用，也可自行上传 */
export interface PresetAvatar {
  id: string;
  src: string;
  label: string;
}

export const PRESET_AVATARS: PresetAvatar[] = [
  { id: "preset-01", src: "/avatars/preset-01.webp", label: "黄色小巫师" },
  { id: "preset-02", src: "/avatars/preset-02.webp", label: "灰猫少年" },
  { id: "preset-03", src: "/avatars/preset-03.webp", label: "围巾小狐狸" },
  { id: "preset-04", src: "/avatars/preset-04.webp", label: "抱星星短发女生" },
  { id: "preset-05", src: "/avatars/preset-05.webp", label: "粉发双马尾女生" },
  { id: "preset-06", src: "/avatars/preset-06.webp", label: "蓝西装职场女生" },
  { id: "preset-07", src: "/avatars/preset-07.webp", label: "小蝙蝠" },
  { id: "preset-08", src: "/avatars/preset-08.webp", label: "举旗柴犬" },
  { id: "preset-09", src: "/avatars/preset-09.webp", label: "小宇航员" },
  { id: "preset-10", src: "/avatars/preset-10.webp", label: "卷发职场女生" },
  { id: "preset-11", src: "/avatars/preset-11.webp", label: "小魔女" },
  { id: "preset-12", src: "/avatars/preset-12.webp", label: "小浣熊" },
  { id: "preset-13", src: "/avatars/preset-13.webp", label: "汉堡先生" },
  { id: "preset-14", src: "/avatars/preset-14.webp", label: "橙发少年" },
  { id: "preset-15", src: "/avatars/preset-15.webp", label: "牛仔外套粉发女生" },
  { id: "preset-16", src: "/avatars/preset-16.webp", label: "棒球帽女生" },
  { id: "preset-17", src: "/avatars/preset-17.webp", label: "灰发绅士" },
  { id: "preset-18", src: "/avatars/preset-18.webp", label: "蓝发女士" },
  { id: "preset-19", src: "/avatars/preset-19.webp", label: "白云宝宝" },
];
