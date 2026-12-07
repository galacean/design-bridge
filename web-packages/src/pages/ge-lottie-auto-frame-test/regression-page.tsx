import FrameRegressionReport from '../../features/frame-comparison/regression/frame-regression-report';

async function registerSuite(root: HTMLElement, options: { signal?: AbortSignal }) {
  const { registerGELottieFrameRegressionSuite } = await import('./frame-regression.spec');

  return registerGELottieFrameRegressionSuite(root, options);
}

export default function RegressionPage() {
  return (
    <FrameRegressionReport
      title="GE → Lottie 批量帧回归"
      description="使用 Lottie 转换得到的 GE 素材，逐帧比较原始 GE 与导出 Lottie。"
      registerSuite={registerSuite}
    >
      每个素材采样 15 帧，展示原始 GE、导出 Lottie 和差异图。默认 30fps；
      可用 <code>?fps=24</code> 设置转换帧率、<code>?max=N</code> 限制数量、
      <code>?fixture=关键词1,关键词2</code> 筛选 URL、<code>?exact=完整URL</code> 精确选择。
      默认仅展示失败素材的帧图，<code>?gallery=all</code> 展示全部。单个素材失败后继续下一项。
    </FrameRegressionReport>
  );
}
