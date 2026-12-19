const CN_REGION_PREFIXES = [
  '内蒙古自治区', '广西壮族自治区', '西藏自治区', '宁夏回族自治区', '新疆维吾尔自治区',
  '黑龙江省', '内蒙古', '黑龙江',
  '北京市', '天津市', '上海市', '重庆市',
  '河北省', '山西省', '辽宁省', '吉林省', '江苏省', '浙江省', '安徽省', '福建省',
  '江西省', '山东省', '河南省', '湖北省', '湖南省', '广东省', '海南省', '四川省',
  '贵州省', '云南省', '陕西省', '甘肃省', '青海省', '台湾省',
  '深圳市', '广州市', '杭州市', '南京市', '苏州市', '无锡市', '宁波市', '温州市',
  '成都市', '武汉市', '西安市', '郑州市', '长沙市', '合肥市', '福州市', '厦门市',
  '青岛市', '济南市', '大连市', '沈阳市', '哈尔滨市', '长春市', '石家庄市', '太原市',
  '南昌市', '昆明市', '贵阳市', '南宁市', '海口市', '兰州市', '银川市', '西宁市', '乌鲁木齐市',
  '呼和浩特市', '拉萨市', '珠海市', '佛山市', '东莞市', '中山市', '常州市', '南通市',
  '北京', '天津', '上海', '重庆',
  '河北', '山西', '辽宁', '吉林', '江苏', '浙江', '安徽', '福建',
  '江西', '山东', '河南', '湖北', '湖南', '广东', '广西', '海南',
  '四川', '贵州', '云南', '西藏', '陕西', '甘肃', '青海', '宁夏', '新疆',
  '深圳', '广州', '杭州', '南京', '苏州', '无锡', '宁波', '温州',
  '成都', '武汉', '西安', '郑州', '长沙', '合肥', '福州', '厦门',
  '青岛', '济南', '大连', '沈阳', '哈尔滨', '长春', '石家庄', '太原',
  '南昌', '昆明', '贵阳', '南宁', '海口', '兰州', '银川', '西宁', '乌鲁木齐',
  '呼和浩特', '拉萨', '珠海', '佛山', '东莞', '中山', '常州', '南通',
]

const LEGAL_SUFFIXES = [
  '股份有限公司', '有限责任公司', '集团有限公司', '股份公司',
  '有限公司', '集团公司', '控股', '集团', '公司',
  'Co., Ltd.', 'Co.,Ltd.', 'Limited', 'Corp.', 'Corporation', 'Inc.', 'LLC', 'Ltd.', 'Ltd',
]

const INDUSTRY_SUFFIXES = [
  '计算机系统', '信息科技', '信息技术', '网络科技', '网络技术', '数字科技', '数字技术',
  '电子科技', '通信技术', '软件技术', '技术服务', '咨询服务', '网络信息', '电子商务',
  '通信', '科技', '技术', '信息', '网络', '软件', '电子', '数字',
]

const GENERIC_STOP_WORDS = new Set([
  '科技', '信息', '网络', '技术', '集团', '公司',
  '软件', '电子', '通信', '数字', '投资', '控股',
  '有限', '股份', '实业', '发展', '建设', '服务',
  '管理', '咨询', '商业', '贸易', '工程', '企业',
])

function hasHan(s: string): boolean {
  return /[\u4e00-\u9fff]/.test(s)
}

function isValidCore(s: string): boolean {
  const t = s.trim()
  if (!t || t.length > 40 || GENERIC_STOP_WORDS.has(t)) return false
  return hasHan(t) ? t.length >= 2 : t.length >= 3
}

/**
 * Extract core brand / trade-name keyword from a Chinese or English company name.
 * Mirrors backend `extractEnterpriseCoreKeyword` and never strips 中国 / 国家 / 中华.
 */
export function extractCoreBrandKeyword(raw: string): string {
  let s = raw.trim()
  if (!s) return ''

  const withoutParens = s.replace(/[（(][^（）()]{1,20}[）)]/g, '').trim()
  if (withoutParens.length >= 2) {
    s = withoutParens
  }

  for (const prefix of CN_REGION_PREFIXES) {
    if (s.startsWith(prefix)) {
      const rest = s.slice(prefix.length).trim()
      if (rest.length >= 2) {
        s = rest
        break
      }
    }
  }

  for (let round = 0; round < 6; round++) {
    let changed = false
    for (const suf of LEGAL_SUFFIXES) {
      if (s.length >= suf.length && s.slice(-suf.length).toLowerCase() === suf.toLowerCase()) {
        const rest = s.slice(0, -suf.length).trim().replace(/[ ,.\-_]+$/, '')
        if (isValidCore(rest) || (hasHan(rest) && rest.length >= 2)) {
          s = rest
          changed = true
          break
        }
      }
    }
    if (changed) continue

    for (const suf of INDUSTRY_SUFFIXES) {
      if (s.endsWith(suf)) {
        const rest = s.slice(0, -suf.length).trim()
        if (isValidCore(rest)) {
          s = rest
          changed = true
          break
        }
      }
    }
    if (!changed) break
  }

  return isValidCore(s) ? s.trim() : ''
}
