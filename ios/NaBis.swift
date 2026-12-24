import SwiftUI
import Combine
import AVFoundation
import UniformTypeIdentifiers

let lime = Color(red:0.83,green:0.99,blue:0.42)
let night = Color(red:0.067,green:0.067,blue:0.08)
struct Word {
    var value: String
    var a, b: Double
}
struct Line {
    var words: [Word]
    var start: Double { words.first!.a }
    var end: Double { words.last!.b }
    var text: String { words.map(\.value).joined(separator:" ") }
}
struct Score {
    var rows = [Line]()
    init(_ raw: String, _ duration: Double) {
        let stamp = try! NSRegularExpression(pattern: #"[\[<](\d{1,3}):(\d{1,2})(?:[\.:](\d{1,3}))?[\]>]"#)
        var lines = [(Double, String)]()
        func time(_ m:NSTextCheckingResult, _ s:NSString) -> Double {
            let frac = m.range(at:3)
            let minutes = Double(s.substring(with:m.range(at:1))) ?? 0
            let sec = Double(s.substring(with:m.range(at:2))) ?? 0
            return minutes*60 + sec + (frac.location == NSNotFound ? 0 : Double("0."+s.substring(with:frac)) ?? 0)
        }
        for str in raw.components(separatedBy:.newlines) where str.utf16.count < 4096 {
            let s=str as NSString
            let ms=stamp.matches(in:str,range:NSRange(location:0,length:s.length)).filter { s.character(at:$0.range.location)==91 }
            guard let last=ms.last else { continue }
            let rest=s.substring(from:NSMaxRange(last.range))
            for m in ms where time(m,s)<duration { lines.append((time(m,s),rest)) }
        }
        lines.sort { $0.0 < $1.0 }
        for (i,pair) in lines.enumerated() {
            let s=pair.1 as NSString
            let limit=i+1<lines.count ? lines[i+1].0 : duration
            var begin=pair.0, cursor=0
            var row = [Word]()
            func append(_ text:String,_ stop:Double) {
                guard stop>begin else { return }
                let parts=text.split(whereSeparator:\.isWhitespace)
                let total=parts.reduce(0){ $0+$1.count }
                var count=0
                for part in parts {
                    let a=begin+(stop-begin)*Double(count)/Double(total)
                    count+=part.count
                    let b=begin+(stop-begin)*Double(count)/Double(total)
                    if !row.isEmpty && row.reduce(0, { $0+$1.value.count+1 }) + part.count > 36 {
                        rows.append(Line(words:row)); row=[]
                    }
                    row.append(Word(value:String(part),a:a,b:b))
                }
            }
            for m in stamp.matches(in:pair.1,range:NSRange(location:0,length:s.length)) {
                let t=min(limit,max(time(m,s),begin))
                append(s.substring(with:NSRange(location:cursor,length:m.range.location-cursor)),t)
                cursor=NSMaxRange(m.range); begin=t
            }
            let tail=s.substring(from:cursor)
            let expected=min(6.5,max(1.5,Double(tail.count)*0.115))
            append(tail,limit-begin>expected+4.5 ? begin+expected : limit)
            if !row.isEmpty { rows.append(Line(words:row)) }
        }
    }
    func cue(_ now:Double) -> (Line?, String, Double, Double) {
        guard !rows.isEmpty else {return (nil,"Инструментал",0,0)}
        let i=rows.firstIndex{ now<$0.end } ?? rows.count-1
        let line=rows[i]
        if now>line.end+0.75 { return (nil,"",0,0) }
        let next=i+1<rows.count ? rows[i+1].text : ""
        var previous=i==0 ? 0 : rows[i-1].end
        for word in line.words {
            if now<word.a {
                let duration=word.a-previous
                if duration>=4.999999 && now>=previous {
                    return (line,next,word.a-now,(word.a-now)/duration)
                }
                break
            }
            previous=word.b
        }
        return (line,next,0,0)
    }
}

struct Selection: Identifiable {
    let source: URL
    var lrc: String
    var name: String
    var id: String { source.path }
}
enum AudioIssue: Error { case channels, duration, empty }

func makeBacking(_ source:URL, _ target:URL) throws {
    let input=try AVAudioFile(forReading:source,commonFormat:.pcmFormatFloat32,interleaved:false)
    let rate=input.processingFormat.sampleRate
    guard input.processingFormat.channelCount==2 else {throw AudioIssue.channels}
    guard Double(input.length)/rate<=720 else {throw AudioIssue.duration}
    let fmt=AVAudioFormat(standardFormatWithSampleRate:rate,channels:1)!
    let out=try AVAudioFile(forWriting:target,settings:fmt.settings)
    let buf=AVAudioPCMBuffer(pcmFormat:input.processingFormat,frameCapacity:8192)!
    let mono=AVAudioPCMBuffer(pcmFormat:fmt,frameCapacity:8192)!
    var low:Float=0, sidePower:Double=0, midPower:Double=0
    let filter=Float(1-exp(-2*Double.pi*115/rate))
    while input.framePosition<input.length {
        try Task.checkCancellation()
        try input.read(into:buf,frameCount:8192)
        if buf.frameLength==0 {break}
        mono.frameLength=buf.frameLength
        let c=buf.floatChannelData!, d=mono.floatChannelData![0]
        for k in 0..<Int(buf.frameLength) {
            let mid=(c[0][k]+c[1][k])*0.5
            let side=(c[0][k]-c[1][k])*0.5
            low+=filter*(mid-low)
            d[k]=min(1,max(-1,side*1.42+low*0.86))
            midPower+=Double(mid*mid); sidePower+=Double(side*side)
        }
        try out.write(from:mono)
    }
    if sidePower<=midPower*0.0005 {throw AudioIssue.empty}
}

@MainActor final class Player: ObservableObject {
    @Published var selection:Selection?
    @Published var saved=[Selection]()
    @Published var notice:String?
    @Published var reduce=true
    @Published var busy=false
    @Published var stage=false
    @Published var running=false
    @Published var time=0.0
    @Published var duration=1.0
    @Published var offset=0.0
    @Published var vocal=0.0 { didSet { mix() } }
    var name="", score=Score("",1), demo=false
    var main:AVAudioPlayer?, original:AVAudioPlayer?
    var scratch:URL?
    var job:Task<Void,Never>?
    private let files=FileManager.default
    let library=URL.documentsDirectory.appending(path:"Мои песни",directoryHint:.isDirectory)
    init() { load() }
    func load() {
        let items=(try? files.contentsOfDirectory(at:library,includingPropertiesForKeys:nil)) ?? []
        saved=items.compactMap { folder in
            guard let src=try? files.contentsOfDirectory(at:folder,includingPropertiesForKeys:nil).first(where:{$0.deletingPathExtension().lastPathComponent=="track"}),
                  let title=try? String(contentsOf:folder.appending(path:"name.txt"),encoding:.utf8) else {return nil}
            let words=(try? String(contentsOf:folder.appending(path:"words.lrc"),encoding:.utf8)) ?? ""
            return Selection(source:src,lrc:words,name:title)
        }.sorted{$0.name<$1.name}
    }
    func save() {
        guard let s=selection else {return}
        let dir=library.appending(path:UUID().uuidString,directoryHint:.isDirectory)
        do {
            try files.createDirectory(at:dir,withIntermediateDirectories:true)
            try files.copyItem(at:s.source,to:dir.appending(path:"track."+s.source.pathExtension))
            try s.lrc.write(to:dir.appending(path:"words.lrc"),atomically:true,encoding:.utf8)
            try s.name.write(to:dir.appending(path:"name.txt"),atomically:true,encoding:.utf8)
            load(); notice="Песня сохранена на iPhone."
        } catch {try? files.removeItem(at:dir); notice="Не удалось сохранить песню."}
    }
    func choose(_ s: Selection?) {
        if let old=selection, old.source.deletingLastPathComponent().standardizedFileURL==URL.temporaryDirectory.standardizedFileURL {
            try? files.removeItem(at:old.source)
        }
        selection=s; offset=0; reduce=true
    }
    func accept(_ url:URL, lyrics:Bool) {
        let granted=url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        do {
            if lyrics {
                let size=try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0
                guard size<=400000 else {throw AudioIssue.empty}
                let text=try String(contentsOf:url,encoding:.utf8)
                guard !Score(text,86400).rows.isEmpty else { throw AudioIssue.empty }
                selection?.lrc=text
            } else {
                let dest=URL.temporaryDirectory.appending(path:UUID().uuidString).appendingPathExtension(url.pathExtension)
                try files.copyItem(at:url,to:dest)
                choose(Selection(source:dest,lrc:"",name:url.deletingPathExtension().lastPathComponent))
            }
        } catch {notice=lyrics ? "Выбери LRC с временными метками в UTF-8." : "Не удалось открыть файл."}
    }
    func start(_ item:Selection, demo:Bool=false) {
        self.demo=demo; name=item.name; busy=true
        job=Task {
            defer { busy=false }
            do {
                let raw=try AVAudioPlayer(contentsOf:item.source)
                guard raw.duration>0 else {throw AudioIssue.empty}
                duration=raw.duration
                if !demo && reduce {
                    let temp=URL.temporaryDirectory.appending(path:UUID().uuidString+".caf")
                    scratch=temp
                    let op=Task.detached(priority:.userInitiated) { try makeBacking(item.source,temp) }
                    try await withTaskCancellationHandler(operation:{ try await op.value },onCancel:{op.cancel()})
                    try Task.checkCancellation()
                    main=try AVAudioPlayer(contentsOf:temp)
                    original=raw
                } else { main=raw; original=nil }
                let session=AVAudioSession.sharedInstance()
                try session.setCategory(.playback); try session.setActive(true)
                score=Score(item.lrc,duration)
                time=0; vocal=0; mix()
                if demo { offset=0 }
                main?.prepareToPlay(); original?.prepareToPlay()
                stage=true; UIApplication.shared.isIdleTimerDisabled=true
                toggle()
            } catch {
                close()
                if Task.isCancelled || error is CancellationError {return}
                if !demo && reduce {
                    reduce=false
                    notice="Для приглушения нужна стереозапись до 12 минут. Можно запустить исходный файл."
                } else { notice="Не удалось воспроизвести запись. Проверь формат." }
            }
        }
    }
    func sample() {
        guard let a=Bundle.main.url(forResource:"demo",withExtension:"mp3"),
              let b=Bundle.main.url(forResource:"demo",withExtension:"lrc") else {return}
        let t=(try? String(contentsOf:b,encoding:.utf8)) ?? ""
        start(Selection(source:a,lrc:t,name:"Весь город поёт"),demo:true)
    }
    func mix() {
        main?.volume=original==nil ? 1 : Float(1-vocal)
        original?.volume=Float(vocal)
    }
    func toggle() {
        guard let p=main else {return}
        if running { p.pause(); original?.pause(); running=false }
        else {
            let at=p.deviceCurrentTime+0.06
            original?.currentTime=p.currentTime
            if !p.play(atTime:at) {notice="Не удалось запустить звук."; return}
            original?.play(atTime:at); running=true
        }
    }
    func seek(_ t:Double) {
        time=min(max(t,0),max(0,duration-0.01))
        main?.currentTime=time; original?.currentTime=time
    }
    func tick() {
        guard running, let p=main else {return}
        if !p.isPlaying && time>=duration-0.35 { seek(0); running=false; original?.pause(); return }
        time=p.currentTime
        if let v=original, v.isPlaying && abs(v.currentTime-time)>0.09 {v.currentTime=time}
    }
    func close() {
        main?.stop(); original?.stop(); main=nil; original=nil
        if let tmp=scratch {try? files.removeItem(at:tmp); scratch=nil}
        running=false; stage=false
        UIApplication.shared.isIdleTimerDisabled=false
        try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation)
    }
}

private func widthOf(_ text:String, _ font:UIFont) -> CGFloat {
    (text as NSString).size(withAttributes:[.font:font]).width
}

struct Lyrics: View {
    let score: Score
    let time: Double
    let width: CGFloat
    let horizontal: Bool

    func progress(_ line:Line?, _ font:UIFont) -> CGFloat {
        guard let line else {return 0}
        var prefix=""
        for word in line.words {
            if time<word.a {break}
            if !prefix.isEmpty {prefix+=" "}
            let left=widthOf(prefix,font)
            prefix+=word.value
            if time<word.b {
                let fraction=CGFloat((time-word.a)/(word.b-word.a))
                return left+(widthOf(prefix,font)-left)*fraction
            }
        }
        return widthOf(prefix,font)
    }

    var body: some View {
        let (line,next,wait,fraction)=score.cue(time)
        let text=line?.text ?? ""
        let ref=UIFont.systemFont(ofSize:40,weight:.bold)
        let longest=max(1,max(widthOf(text,ref),widthOf(next,ref)))
        let size=min(horizontal ? 50.0 : 36.0, (width-4)*40/longest)
        let font=UIFont.systemFont(ofSize:size,weight:.bold)
        let filled=progress(line,font)
        VStack(spacing:horizontal ? 9 : 18) {
            ZStack {
                if wait>0 {
                    Circle().stroke(.white.opacity(0.13),lineWidth:3)
                    Circle().trim(from:0,to:CGFloat(fraction))
                        .stroke(lime,style:StrokeStyle(lineWidth:3,lineCap:.round))
                        .rotationEffect(.degrees(-90))
                    Text(String(Int(ceil(wait)))).font(.title2.bold()).monospacedDigit()
                }
            }.frame(width:horizontal ? 46 : 62,height:horizontal ? 46 : 62)
            Text(text).fixedSize()
                .overlay(alignment:.leading) {
                    Text(text).foregroundStyle(lime).fixedSize()
                        .mask(alignment:.leading) {
                            Rectangle().frame(width:filled)
                        }
                }
                .overlay(alignment:.bottomLeading) {
                    if !text.isEmpty {
                        Rectangle().fill(.white.opacity(0.28))
                            .frame(height:2)
                            .overlay(alignment:.leading) {
                                Rectangle().fill(lime).frame(width:filled)
                            }
                            .clipped()
                            .offset(y:4)
                    }
                }
            Text(next).fixedSize()
        }
        .font(Font(font))
        .foregroundStyle(.white)
        .lineLimit(1)
        .frame(width:width)
    }
}

struct Stage: View {
    @ObservedObject var p:Player
    @State private var ticks=Timer.publish(every:1.0/60,on:.main,in:.common).autoconnect()
    func clock(_ t:Double) -> String {
        String(format:"%d:%02d",Int(t)/60,Int(t)%60)
    }
    var body: some View {
        GeometryReader { geo in
            let horizontal=geo.size.width>geo.size.height
            VStack(spacing:0) {
                HStack(spacing:14) {
                    Button(action:p.close) {
                        Image(systemName:"chevron.down").frame(width:44,height:44).background(.white.opacity(0.1),in:Circle())
                    }.accessibilityLabel("Закрыть")
                    Text(p.name).font(.headline).lineLimit(1)
                    Spacer(minLength:0)
                    Text(clock(p.time)+" / "+clock(p.duration)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }.padding(.top,horizontal ? 6 : 12)
                Spacer(minLength:4)
                Lyrics(score:p.score,time:p.time+p.offset,width:max(8,geo.size.width-40),horizontal:horizontal)
                Spacer(minLength:4)
                if p.original != nil {
                    HStack {
                        Image(systemName:"mic.fill")
                        Text("Вокал")
                        Slider(value:$p.vocal,in:0...1,step:0.01).accessibilityLabel("Громкость вокала")
                        Text("\(Int((p.vocal*100).rounded())) %").monospacedDigit().frame(width:62)
                    }.font(.subheadline).frame(maxWidth:440)
                }
                HStack(spacing:38) {
                    Button { p.seek(p.time-5) } label: { Image(systemName:"gobackward.5").frame(width:48,height:48) }
                    Button(action:p.toggle) {
                        Image(systemName:p.running ? "pause.fill" : "play.fill")
                            .frame(width:58,height:58).foregroundStyle(night).background(lime,in:Circle())
                    }.accessibilityLabel(p.running ? "Пауза" : "Играть")
                    Button { p.seek(p.time+5) } label: { Image(systemName:"goforward.5").frame(width:48,height:48) }
                }.font(.title2.bold()).padding(.vertical,horizontal ? 5 : 20)
            }
            .foregroundStyle(.white)
            .padding(.horizontal,20)
            .frame(width:geo.size.width,height:geo.size.height)
            #if targetEnvironment(simulator)
            .onChange(of:geo.size,initial:true) { _,size in
                guard CommandLine.arguments.contains("--demo-test") else {return}
                let orientation=size.width>size.height ? "landscape" : "portrait"
                try? orientation.write(to:URL.documentsDirectory.appending(path:"stage.txt"),atomically:true,encoding:.utf8)
            }
            #endif
        }
        .background {
            RadialGradient(colors:[Color(red:0.25,green:0.20,blue:0.37),
                Color(red:0.125,green:0.106,blue:0.21),Color(red:0.063,green:0.063,blue:0.094)],
                center:UnitPoint(x:0.74,y:0.14),startRadius:0,endRadius:800)
                .ignoresSafeArea()
        }
        .overlay {
            VStack(spacing:0) {
                Spacer()
                GeometryReader { geo in
                    ZStack(alignment:.leading) {
                        Rectangle().fill(.white.opacity(0.22))
                        Rectangle().fill(lime).frame(width:geo.size.width*min(1,p.time/max(0.01,p.duration)))
                    }
                }.frame(height:6)
            }.ignoresSafeArea(.container,edges:[.bottom,.horizontal]).allowsHitTesting(false)
        }
        .onReceive(ticks) { _ in p.tick() }
    }
}

struct Library: View {
    @ObservedObject var p:Player
    @State private var picker=false
    @State private var lyrics=false
    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:22) {
                HStack {
                    Image(systemName:"waveform").foregroundStyle(lime)
                    Text("На бис")
                    Spacer()
                }.font(.largeTitle.bold())
                VStack(alignment:.leading,spacing:14) {
                    Text(p.selection?.name ?? "Какую песню споём?")
                        .font(.title2.bold()).lineLimit(3)
                    if let s=p.selection {
                        Button { lyrics=true; picker=true } label: {
                            Label(s.lrc.isEmpty ? "Добавить текст LRC" : "Заменить текст LRC",systemImage:"text.alignleft")
                        }.frame(minHeight:42)
                        if !s.lrc.isEmpty {
                            HStack {
                                Text("Сдвиг текста")
                                Spacer()
                                Text(String(format:"%+.1f с",p.offset)).monospacedDigit()
                                Stepper("Сдвиг текста",value:$p.offset,in:-15...15,step:0.1).labelsHidden()
                            }
                        }
                        Toggle("Приглушить вокал",isOn:$p.reduce)
                        Text(p.reduce ? "Нужна стереозапись до 12 минут. Громкость вокала можно менять во время песни." : "Воспроизведение исходной записи. Подходит для готовых минусовок.").font(.footnote).foregroundStyle(.secondary)
                        Button { p.start(s) } label: {
                            Label("Спеть",systemImage:"play.fill").frame(maxWidth:.infinity,minHeight:38)
                        }.buttonStyle(.borderedProminent).foregroundStyle(night)
                        HStack {
                            Button("Сохранить",action:p.save)
                            Spacer()
                            Button("Другая песня") {p.choose(nil)}
                        }.frame(minHeight:44)
                    } else {
                        Text("Выбери запись или минусовку в «Файлах». К ней можно добавить текст с метками времени.").foregroundStyle(.secondary)
                        Button {lyrics=false; picker=true} label: {
                            Label("Выбрать аудио",systemImage:"folder.fill").frame(maxWidth:.infinity,minHeight:38)
                        }.buttonStyle(.borderedProminent).foregroundStyle(night)
                        Button(action:p.sample) {
                            Label("Спеть демо",systemImage:"play.circle").frame(maxWidth:.infinity,minHeight:44)
                        }
                    }
                }.padding(20).background(.white.opacity(0.065),in:RoundedRectangle(cornerRadius:24))
                if !p.saved.isEmpty {
                    Text("Мои песни").font(.title2.bold())
                    ForEach(p.saved) { s in
                        Button {p.choose(s)} label: {
                            HStack {
                                Image(systemName:"music.note")
                                Text(s.name).lineLimit(2).foregroundStyle(.white)
                                Spacer()
                                Image(systemName:"chevron.right")
                            }.frame(minHeight:44)
                        }
                        Divider()
                    }
                }
            }.padding(20).frame(maxWidth:560)
        }.frame(maxWidth:.infinity)
        .fileImporter(isPresented:$picker,allowedContentTypes:lyrics ? [.data] : [.audio]) { result in
            if case let .success(url)=result {p.accept(url,lyrics:lyrics)}
            else if case let .failure(e)=result {p.notice=e.localizedDescription}
        }
    }
}

struct ContentView: View {
    @StateObject private var p=Player()
    @Environment(\.scenePhase) private var phase
    var body: some View {
        ZStack {
            night.ignoresSafeArea()
            if p.stage { Stage(p:p) }
            else if p.busy {
                VStack(spacing:28) {
                    ProgressView("Подготовка записи")
                    Button("Отменить"){p.job?.cancel()}.frame(minHeight:44)
                }
            } else {Library(p:p)}
        }
        .tint(lime)
        .preferredColorScheme(.dark)
        .onChange(of:phase) { _,state in
            if state != .active && p.running {p.toggle()}
        }
        .alert("На бис",isPresented:Binding(get:{p.notice != nil},set:{if !$0 {p.notice=nil}})) {
            Button("Закрыть",role:.cancel){}
        } message: {Text(p.notice ?? "")}
        #if targetEnvironment(simulator)
        .task {
            guard CommandLine.arguments.contains("--demo-test") else {return}
            let raw=try! String(contentsOf:Bundle.main.url(forResource:"demo",withExtension:"lrc")!,encoding:.utf8)
            let score=Score(raw,32)
            precondition(score.rows.count==8 && score.cue(1).2==0)
            let rest=Score("[00:00]<00:00>A<00:01><00:06>B<00:07>",8)
            precondition(rest.cue(2).2==4 && rest.cue(2).3==0.8)
            precondition(Score("[00:04.99]A",8).cue(1).2==0)
            p.score=score; p.time=3.76; p.duration=32; p.name="Весь город поёт"; p.stage=true
            if CommandLine.arguments.contains("--landscape-test") {
                let source=Bundle.main.url(forResource:"demo",withExtension:"mp3")!
                let backing=URL.temporaryDirectory.appending(path:"test.caf")
                try! makeBacking(source,backing)
                p.scratch=backing
                p.main=try! AVAudioPlayer(contentsOf:backing)
                p.original=try! AVAudioPlayer(contentsOf:source)
                precondition(abs(p.main!.duration-p.original!.duration)<0.15)
                p.vocal=0.25
                precondition(p.main?.volume==0.75 && p.original?.volume==0.25)
                p.vocal=0
                p.score=Score("[00:07.060]"+score.rows[0].text+"\n[00:10.060]"+score.rows[1].text,32)
                precondition(p.score.cue(p.time).2>3 && p.original?.volume==0)
                try? await Task.sleep(for:.seconds(1))
                if let scene=UIApplication.shared.connectedScenes.first as? UIWindowScene {
                    scene.requestGeometryUpdate(.iOS(interfaceOrientations:.landscapeRight))
                }
            }
        }
        #endif
    }
}
@main struct NaBisApp: App {
    var body: some Scene {WindowGroup {ContentView()}}
}
