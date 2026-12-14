"""把独立桌面版的自测截图排成一页连接说明。仅使用文档示例地址。"""
import os
from pathlib import Path
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

ROOT = Path(__file__).resolve().parents[1]
ART = Path(os.environ.get("SMART_CAPTURES", ROOT / "tmp" / "pdfs"))
OUT = Path(os.environ.get("SMART_GUIDE_OUT", ROOT / "output" / "pdf")) / "MicroWIN连接指南.pdf"
OUT.parent.mkdir(parents=True, exist_ok=True)
for name, file in (("CN", "msyh.ttc"), ("B", "msyhbd.ttc"), ("Mono", "consolab.ttf")):
    pdfmetrics.registerFont(TTFont(name, Path(os.environ["WINDIR"], "Fonts", file).as_posix()))

W,H=A4
L,R=33,W-33
width=R-L
ink="#102A42"
muted="#435E72"
blue="#125C9D"
green="#006F60"
white="#FFFFFF"
line="#CEDDE8"
paper="#F0F6FA"
p=Canvas(str(OUT),pagesize=A4,pageCompression=1,invariant=1)
p.setTitle("MicroWIN 连接指南 | S7-200 SMART 仿真器")
p.setSubject("使用同一台 Windows 电脑调试仿真 CPU")
p.setAuthor("S7-200 SMART 仿真器")
p.setCreator("SMART Simulator")
def text(x,y,s,size=10.6,color=ink,font="CN",right=False,limit=None):
    w=pdfmetrics.stringWidth(s,font,size)
    if right: x-=w
    if x+w>R+0.2 or x<L-0.2 or limit and w>limit:
        raise ValueError((s,x,w,limit))
    p.setFillColor(HexColor(color))
    p.setFont(font,size)
    p.drawString(x,H-y,s)
    return w
def box(x,y,w,h,c,r=0):
    p.setFillColor(HexColor(c))
    p.roundRect(x,H-y-h,w,h,r,fill=1,stroke=0)
def rule(y):
    box(L,y,width,0.65,line)
def step(i,y,title,tag):
    box(L,y-15,21,21,blue,4)
    text(L+6.3,y,str(i),13.2,white,"B")
    text(L+30,y,title,14.6,ink,"B")
    text(R,y-1,tag,9,blue,"B",True)
def image(name,x,y,w):
    im=ImageReader(str(ART/(name+".png")))
    wi,hi=im.getSize()
    h=w*hi/wi
    p.drawImage(im,x,H-y-h,w,h,mask="auto")
    return h
def link(x,y,label,url):
    w=text(x,y,label,8.1,blue)
    p.linkURL(url,(x,H-y-2,x+w,H-y+10),relative=0,thickness=0)
    return w
box(0,0,W,5,"#047F77")
text(L,27,"S7-200 SMART 仿真器   /   连接指南",9.6,green,"B")
text(R,27,"Windows 桌面版     ·     Micro/WIN SMART V2.8",9.1,muted,"CN",True)
text(L,59,"MicroWIN 怎么连到仿真 CPU",23,ink,"B")
text(L,81,"在同一台电脑上写程序、看输入输出，不需要实体 PLC。第一次连接，先用内置示例验证通信。",10.7,muted)
box(L,95,width,57,paper,6)
text(L+15,117,"STEP 7-Micro/WIN SMART",12,blue,"B")
text(L+15,138,"写程序、下载到仿真器、在线监控",9.7,muted)
text(L+333,117,"200 SMART 仿真 CPU",12,green,"B")
text(L+333,138,"扫描程序、模拟输入、计算输出",9.7,muted)
text(L+233,116,"本机 TCP/IP",9,green,"B")
p.setStrokeColor(HexColor(green))
p.setLineWidth(1.55)
for a,b,c,d in [(208,130,310,130),(208,130,214,125),(208,130,214,135),(310,130,304,125),(310,130,304,135)]:
    p.line(L+a,H-b,L+c,H-d)
step(1,182,"在仿真器里开启直连","仿真器   /   右上角「连接教程」")
text(L,206,"先选本机网卡，有 PLCSIM 虚拟网卡时优先选它。点「开启直连」，看到「等待连接」就可以继续。",10.4)
box(L,218,width,117,"#152437",5)
image("guide-off",L+10,221,width-20)
text(L,353,"点「复制 IP」。图中的 192.0.2.18 仅作示例，请用你自己窗口显示的地址。",10.4,blue,"B")
rule(367)
step(2,393,"让 MicroWIN 找到这台 CPU","MicroWIN   /   项目树")
text(L,417,"双击「通信」，选择上一步同一张网卡的 TCP/IP 接口。点「添加 CPU」，粘贴 IP，只填地址。",10.65)
box(L,429,321,54,"#0E1D2D",4)
text(L+8,444,"仿真器   /   从这里复制",8.7,"#A4DDFF","B")
image("guide-ip",L+8,449,305)
box(L+345,429,width-345,54,paper,4)
text(L+355,445,"MicroWIN   /   添加 CPU（示意）",8.7,blue,"B")
text(L+355,469,"IP 地址",9,muted)
box(L+396,451,121,24,white,3)
text(L+407,467,"192.0.2.18",13.3,ink,"Mono")
p.setStrokeColor(HexColor(green))
for a,b,c,d in [(324,460,342,460),(337,455,342,460),(337,465,342,460)]:
    p.line(L+a,H-b,L+c,H-d)
text(L,502,"点「确定」返回列表，选中刚添加的 CPU，再点一次「确定」。使用手动添加即可，无需搜索。",10.6)
rule(518)
step(3,545,"用一个会跳动的数值验证通信","两边一起看   /   先不用下载")
text(L,568,"仿真器点「运行示例」，确认 RUN、扫描中、倍速 1×。已载入自己的程序时，点工作台的 RUN。",10.5)
text(L,588,"在 MicroWIN 的「状态图表」填入 SM0.5，开启「图表状态」。仿真器显示「已连接」后观察几秒。",10.35)
box(L,601,width,35,"#152437",4)
image("guide-clock",L+10,609,width-20)
text(L,656,"SM0.5 是时钟位，约每半秒翻转一次。两边都在 0 和 1 之间变化，就读到了正在扫描的仿真 CPU。",10.1,green,"B")
text(L,676,"调试自己的程序时，先核对目标 IP 和 CPU 型号，再下载。下载程序块会替换仿真器中的程序。",10.35,muted)
box(L,694,width,96,paper,5)
text(L+13,715,"遇到问题，先看状态",11.4,ink,"B")
for y,title,desc in [
    (736,"等待连接","已开启直连。核对网卡和 IP，打开图表状态。结束在线监视后也可能回到等待。"),
    (756,"已连接，值不动","检查 CPU 是否处于 RUN。若已暂停，点「继续仿真」，把倍速调回 1×。"),
    (776,"开启失败","同一地址只开一处直连。先断开其他仿真器，再按提示检查 TCP 102 端口。")]:
    text(L+13,y,title,9.45,blue,"B")
    text(L+105,y,desc,9.45,muted)
text(L,814,"西门子参考资料",8.1,muted)
x=L+68
x+=link(x,814,"连接到 CPU  /  系统手册 3.1","https://cache.industry.siemens.com/dl/files/610/109745610/att_1154701/v1/s7-200_SMART_system_manual_zh-CHS.pdf#page=50")+16
link(x,814,"SM0.5  /  常用特殊存储器位","https://cache.industry.siemens.com/dl/files/610/109745610/att_912130/v1/s7-200_SMART_system_manual_zh-CHS.pdf#page=889")
text(R,814,"独立版 0.4.0     /     第 1 页",8.1,muted,"CN",True)
p.showPage()
p.save()
print(OUT)
